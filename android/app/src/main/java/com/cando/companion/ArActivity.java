package com.cando.companion;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.Typeface;
import android.graphics.drawable.AnimatedImageDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaPlayer;
import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import android.opengl.GLSurfaceView;
import android.opengl.GLUtils;
import android.opengl.Matrix;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.google.ar.core.Anchor;
import com.google.ar.core.ArCoreApk;
import com.google.ar.core.Camera;
import com.google.ar.core.Config;
import com.google.ar.core.Coordinates2d;
import com.google.ar.core.Frame;
import com.google.ar.core.HitResult;
import com.google.ar.core.Plane;
import com.google.ar.core.Pose;
import com.google.ar.core.Session;
import com.google.ar.core.Trackable;
import com.google.ar.core.TrackingState;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.LinkedList;
import java.util.concurrent.ConcurrentLinkedQueue;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.Image;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.tensorflow.lite.support.image.TensorImage;
import org.tensorflow.lite.task.vision.detector.Detection;
import org.tensorflow.lite.task.vision.detector.ObjectDetector;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Popo's floor AR guide. ARCore finds the real floor; the child taps the floor next to the spot
 * (the bed), and a 2D Popo stands there, always facing the camera, while the step plays.
 */
public class ArActivity extends AppCompatActivity implements GLSurfaceView.Renderer {
    private static final String TAG = "CandoAR";
    // Popo's animated poses (frames cut from the pointing gifs): 0 = points left, 1 = points right, 2 = thumbs up
    private static final String[] POSES = {"left", "right", "thumbs"};
    private static final int[][] POSE_MS = {{400, 1000, 300}, {400, 1000, 300}, {370, 120, 120, 120, 120, 120, 370}};
    private final Sprite[] poses = {new Sprite(), new Sprite(), new Sprite()};
    private Anchor shownAnchor;
    private long shownAt;

    private GLSurfaceView gl;
    private Session session;
    private boolean installRequested, cameraTextureSet;
    private final Background bg = new Background();
    private final Sprite arrowSprite = new Sprite();
    // parts of the bed, as a share of the bed's box in the upright picture (x, y); the far end is the head end
    private static final java.util.Map<String, float[]> PARTS = new java.util.HashMap<>();
    static {
        PARTS.put("bed", new float[]{0.5f, 0.5f});
        PARTS.put("sheet", new float[]{0.5f, 0.5f});
        PARTS.put("pillow", new float[]{0.5f, 0.22f});
        PARTS.put("head", new float[]{0.5f, 0.22f});
        PARTS.put("blanket", new float[]{0.5f, 0.6f});
        PARTS.put("foot", new float[]{0.5f, 0.85f});
        PARTS.put("edge", new float[]{0.12f, 0.6f});
    }
    private final java.util.Map<String, Anchor> spots = new java.util.HashMap<>();
    private volatile java.util.Map<String, float[]> pendingSpots; // raw camera pixels per part
    private boolean wantSpots;
    private final ConcurrentLinkedQueue<MotionEvent> taps = new ConcurrentLinkedQueue<>();
    private Anchor anchor;
    private int viewW, viewH;
    private String lastHint = "";
    private long startedAt;

    // ---- spotting the bed (or sink, table…) so Popo can stand next to it by himself ----
    private final ArrayList<String> targets = new ArrayList<>();
    private String targetName = "";
    private ObjectDetector detector;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean busy;
    private volatile float[] foundRaw; // a point in camera-image pixels: the floor at the found thing
    private volatile String foundLabel;
    private long lastLook;
    private int sensorDeg = 90;

    private JSONArray steps;
    private int idx;
    private boolean voice;
    private final ArrayList<Integer> done = new ArrayList<>();
    private MediaPlayer player;
    private final LinkedList<String> queue = new LinkedList<>();

    private TextView title, text, hint, arrow, nextBtn;
    private ImageView gif;

    // ---------- lifecycle ----------
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        try {
            JSONObject p = new JSONObject(getIntent().getStringExtra("payload"));
            steps = p.getJSONArray("steps");
            voice = p.optBoolean("voice", true);
            JSONArray t = p.optJSONArray("targets");
            if (t != null) for (int i = 0; i < t.length(); i++) targets.add(t.optString(i).toLowerCase());
            targetName = p.optString("targetName", targets.isEmpty() ? "" : targets.get(0));
        } catch (Exception e) { fail("bad-payload"); return; }
        if (steps.length() == 0) { fail("no-steps"); return; }
        for (int i = 0; i < steps.length(); i++) if (!steps.optJSONObject(i).optString("spot").isEmpty()) wantSpots = true;
        buildUi();
        showStep();
        if (!targets.isEmpty()) worker.execute(() -> {
            try {
                ObjectDetector.ObjectDetectorOptions o = ObjectDetector.ObjectDetectorOptions.builder().setMaxResults(6).setScoreThreshold(0.35f).build();
                detector = ObjectDetector.createFromFileAndOptions(this, "detect.tflite", o);
            } catch (Throwable e) { Log.w(TAG, "no detector", e); }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (steps == null) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CAMERA}, 7);
            return;
        }
        try {
            if (session == null) {
                if (ArCoreApk.getInstance().requestInstall(this, !installRequested) == ArCoreApk.InstallStatus.INSTALL_REQUESTED) {
                    installRequested = true;
                    return;
                }
                session = new Session(this);
                Config c = new Config(session);
                c.setPlaneFindingMode(Config.PlaneFindingMode.HORIZONTAL);
                c.setFocusMode(Config.FocusMode.AUTO);
                c.setUpdateMode(Config.UpdateMode.LATEST_CAMERA_IMAGE);
                // shiny or plain floors are slow to detect: let a tap place Popo straight away
                c.setInstantPlacementMode(Config.InstantPlacementMode.LOCAL_Y_UP);
                session.configure(c);
                try {
                    CameraManager cm = (CameraManager) getSystemService(CAMERA_SERVICE);
                    Integer d = cm.getCameraCharacteristics(session.getCameraConfig().getCameraId()).get(CameraCharacteristics.SENSOR_ORIENTATION);
                    if (d != null) sensorDeg = d;
                } catch (Exception ignored) { }
            }
            session.resume();
        } catch (Exception e) {
            Log.w(TAG, "ARCore could not start", e);
            fail("arcore");
            return;
        }
        gl.onResume();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (gl != null) gl.onPause();
        if (session != null) session.pause();
        stopAudio();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        stopAudio();
        if (session != null) { session.close(); session = null; }
        worker.execute(() -> { if (detector != null) detector.close(); detector = null; });
        worker.shutdown();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (res.length == 0 || res[0] != PackageManager.PERMISSION_GRANTED) fail("camera");
    }

    @Override
    public void onBackPressed() { finishWith(false); }

    private void fail(String why) {
        Intent d = new Intent();
        d.putExtra("error", why);
        d.putExtra("done", toArray());
        setResult(RESULT_OK, d);
        finish();
    }

    private void finishWith(boolean finished) {
        Intent d = new Intent();
        d.putExtra("done", toArray());
        d.putExtra("finished", finished);
        setResult(RESULT_OK, d);
        finish();
    }

    private int[] toArray() {
        int[] a = new int[done.size()];
        for (int i = 0; i < a.length; i++) a[i] = done.get(i);
        return a;
    }

    // ---------- screen ----------
    private int dp(float v) { return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics())); }

    private GradientDrawable round(int color, float radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(radius));
        return g;
    }

    private Button pill(String label, int bgColor, int fg) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextColor(fg);
        b.setTextSize(16);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setBackground(round(bgColor, 28));
        b.setMinHeight(dp(52));
        b.setPadding(dp(18), 0, dp(18), 0);
        return b;
    }

    private void buildUi() {
        int navy = Color.rgb(31, 26, 61), purple = Color.rgb(108, 75, 230);
        FrameLayout root = new FrameLayout(this);
        gl = new GLSurfaceView(this);
        gl.setPreserveEGLContextOnPause(true);
        gl.setEGLContextClientVersion(2);
        gl.setEGLConfigChooser(8, 8, 8, 8, 16, 0);
        gl.setRenderer(this);
        gl.setRenderMode(GLSurfaceView.RENDERMODE_CONTINUOUSLY);
        gl.setOnTouchListener((v, e) -> {
            if (e.getAction() == MotionEvent.ACTION_UP) taps.offer(MotionEvent.obtain(e));
            return true;
        });
        root.addView(gl, new FrameLayout.LayoutParams(-1, -1));

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.VERTICAL);
        top.setPadding(dp(16), dp(36), dp(16), 0);
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        Button close = pill("×  Close", Color.WHITE, navy);
        close.setOnClickListener(v -> finishWith(false));
        bar.addView(close, new LinearLayout.LayoutParams(-2, dp(46)));
        View gap = new View(this);
        bar.addView(gap, new LinearLayout.LayoutParams(0, 1, 1));
        TextView tag = new TextView(this);
        tag.setText("AR · Popo guide");
        tag.setTextColor(Color.WHITE);
        tag.setTypeface(Typeface.DEFAULT_BOLD);
        tag.setBackground(round(navy, 20));
        tag.setPadding(dp(14), dp(10), dp(14), dp(10));
        bar.addView(tag);
        top.addView(bar);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(round(Color.WHITE, 20));
        card.setPadding(dp(16), dp(12), dp(12), dp(12));
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        title = new TextView(this);
        title.setTextColor(purple);
        title.setTextSize(12);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        text = new TextView(this);
        text.setTextColor(navy);
        text.setTextSize(19);
        text.setTypeface(Typeface.DEFAULT_BOLD);
        words.addView(title);
        words.addView(text);
        card.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
        gif = new ImageView(this);
        gif.setScaleType(ImageView.ScaleType.CENTER_CROP);
        gif.setClipToOutline(true);
        gif.setBackground(round(Color.rgb(241, 235, 255), 14));
        card.addView(gif, new LinearLayout.LayoutParams(dp(84), dp(84)));
        LinearLayout.LayoutParams cl = new LinearLayout.LayoutParams(-1, -2);
        cl.topMargin = dp(12);
        top.addView(card, cl);
        root.addView(top, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));

        arrow = new TextView(this);
        arrow.setText("➜");
        arrow.setTextSize(56);
        arrow.setTextColor(Color.WHITE);
        arrow.setShadowLayer(12, 0, 2, Color.argb(160, 0, 0, 0));
        arrow.setVisibility(View.GONE);
        root.addView(arrow, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

        LinearLayout foot = new LinearLayout(this);
        foot.setOrientation(LinearLayout.VERTICAL);
        foot.setPadding(dp(16), 0, dp(16), dp(24));
        hint = new TextView(this);
        hint.setTextColor(Color.WHITE);
        hint.setTextSize(16);
        hint.setTypeface(Typeface.DEFAULT_BOLD);
        hint.setGravity(Gravity.CENTER);
        hint.setBackground(round(Color.argb(170, 31, 26, 61), 18));
        hint.setPadding(dp(14), dp(10), dp(14), dp(10));
        foot.addView(hint, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout row = new LinearLayout(this);
        row.setPadding(0, dp(12), 0, 0);
        Button again = pill("🔊  Hear it again", Color.WHITE, navy);
        again.setOnClickListener(v -> playStep());
        nextBtn = pill("Next  ➜", purple, Color.WHITE);
        nextBtn.setOnClickListener(v -> next());
        LinearLayout.LayoutParams half = new LinearLayout.LayoutParams(0, dp(54), 1);
        half.rightMargin = dp(10);
        row.addView(again, half);
        row.addView(nextBtn, new LinearLayout.LayoutParams(0, dp(54), 1));
        foot.addView(row);
        root.addView(foot, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        setContentView(root);
        setHint("Opening the camera…");
    }

    private void setHint(String s) {
        if (s.equals(lastHint)) return;
        lastHint = s;
        runOnUiThread(() -> hint.setText(s));
    }

    private JSONObject step() { return steps.optJSONObject(idx); }

    private void showStep() {
        JSONObject s = step();
        title.setText(s.optString("title"));
        text.setText(s.optString("text"));
        nextBtn.setText(idx == steps.length() - 1 ? "Finish  ✓" : "Next  ➜");
        showGif(s.optString("gif", ""));
        play(s.optJSONArray("audio"));
    }

    private void next() {
        done.add(step().optInt("num"));
        if (idx >= steps.length() - 1) { finishWith(true); return; }
        idx++;
        showStep();
    }

    private void showGif(String path) {
        gif.setImageDrawable(null);
        if (path.isEmpty()) { gif.setVisibility(View.GONE); return; }
        gif.setVisibility(View.VISIBLE);
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                Drawable d = ImageDecoder.decodeDrawable(ImageDecoder.createSource(getAssets(), "public/" + path));
                gif.setImageDrawable(d);
                if (d instanceof AnimatedImageDrawable) ((AnimatedImageDrawable) d).start();
            } else {
                try (InputStream in = getAssets().open("public/" + path)) { gif.setImageBitmap(BitmapFactory.decodeStream(in)); }
            }
        } catch (Exception e) { gif.setVisibility(View.GONE); }
    }

    // ---------- Popo's voice ----------
    private void playStep() {
        JSONArray a = step().optJSONArray("audio");
        if (a == null || a.length() == 0) return;
        JSONArray last = new JSONArray();
        last.put(a.optString(a.length() - 1)); // just the step line, not the quest intro again
        boolean was = voice;
        voice = true;
        play(last);
        voice = was;
    }

    private void play(JSONArray files) {
        stopAudio();
        if (!voice || files == null) return;
        for (int i = 0; i < files.length(); i++) queue.add(files.optString(i));
        playNext();
    }

    private void playNext() {
        String f = queue.poll();
        if (f == null) return;
        try {
            AssetFileDescriptor fd = getAssets().openFd("public/" + f);
            MediaPlayer mp = new MediaPlayer();
            mp.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
            fd.close();
            mp.setOnCompletionListener(m -> { m.release(); if (player == m) { player = null; playNext(); } });
            mp.prepare();
            player = mp;
            mp.start();
        } catch (Exception e) {
            Log.w(TAG, "no audio " + f);
            playNext();
        }
    }

    private void stopAudio() {
        queue.clear();
        if (player != null) { try { player.stop(); } catch (Exception ignored) { } player.release(); player = null; }
    }

    // ---------- rendering ----------
    @Override
    public void onSurfaceCreated(GL10 g, EGLConfig c) {
        GLES20.glClearColor(0.1f, 0.1f, 0.15f, 1f);
        bg.create();
        for (int i = 0; i < POSES.length; i++) {
            ArrayList<Bitmap> frames = new ArrayList<>();
            for (int f = 0; f < POSE_MS[i].length; f++) {
                try (InputStream in = getAssets().open("popo/" + POSES[i] + "_" + f + ".png")) { frames.add(BitmapFactory.decodeStream(in)); }
                catch (Exception e) { Log.w(TAG, "no popo frame " + POSES[i] + f, e); }
            }
            poses[i].create(frames.toArray(new Bitmap[0]));
        }
        arrowSprite.create(arrowBitmap());
        cameraTextureSet = false;
    }

    @Override
    public void onSurfaceChanged(GL10 g, int w, int h) {
        GLES20.glViewport(0, 0, w, h);
        viewW = w;
        viewH = h;
        if (session != null) session.setDisplayGeometry(getWindowManager().getDefaultDisplay().getRotation(), w, h);
    }

    @Override
    public void onDrawFrame(GL10 g) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT | GLES20.GL_DEPTH_BUFFER_BIT);
        if (session == null) return;
        try {
            if (!cameraTextureSet) {
                session.setCameraTextureName(bg.tex);
                session.setDisplayGeometry(getWindowManager().getDefaultDisplay().getRotation(), viewW, viewH);
                cameraTextureSet = true;
            }
            Frame frame = session.update();
            Camera cam = frame.getCamera();
            bg.draw(frame);
            MotionEvent tap = taps.poll();
            if (startedAt == 0) startedAt = System.currentTimeMillis();
            if (cam.getTrackingState() != TrackingState.TRACKING) {
                if (tap != null) taps.offer(tap); // keep the tap until tracking starts
                setHint(anchor == null ? "Move your phone a little, side to side" : "Hold still… finding Popo again");
                return;
            }
            if (tap != null) placePopo(frame, tap);
            if (anchor == null || (wantSpots && spots.isEmpty())) lookForTarget(frame);
            if (anchor == null || anchor.getTrackingState() == TrackingState.STOPPED) {
                boolean floor = false;
                for (Plane p : session.getAllTrackables(Plane.class)) {
                    if (p.getTrackingState() == TrackingState.TRACKING && p.getType() == Plane.Type.HORIZONTAL_UPWARD_FACING) { floor = true; break; }
                }
                String thing = targetName.isEmpty() ? "the spot" : "your " + targetName;
                if (detector != null) setHint("Point the camera at " + thing + ". Popo will find it! (or tap the floor next to it)");
                else setHint(floor ? "Found the floor! Tap the floor next to " + thing
                        : System.currentTimeMillis() - startedAt > 2500 ? "Tap the floor next to " + thing : "Move your phone slowly to look at the floor");
                hideArrow();
                return;
            }
            float[] proj = new float[16], view = new float[16], vp = new float[16];
            cam.getProjectionMatrix(proj, 0, 0.05f, 50f);
            cam.getViewMatrix(view, 0);
            Matrix.multiplyMM(vp, 0, proj, 0, view, 0);
            Pose a = anchor.getPose(), c = cam.getPose();
            float t = (System.nanoTime() % 6_000_000_000L) / 1e9f;
            // which pose: thumbs up when Popo has just appeared (or the step has no spot), else point toward the spot
            long nowMs = System.currentTimeMillis();
            if (anchor != shownAnchor) { shownAnchor = anchor; shownAt = nowMs; }
            JSONObject cur = step();
            Anchor tg = cur == null || cur.optString("spot").isEmpty() ? null : spots.get(cur.optString("spot"));
            int pose = 2;
            if (tg != null && tg.getTrackingState() == TrackingState.TRACKING && nowMs - shownAt > 3500) {
                Pose tp = tg.getPose();
                pose = ndcX(vp, tp.tx(), tp.ty() + 0.1f, tp.tz()) < ndcX(vp, a.tx(), a.ty() + 0.3f, a.tz()) ? 0 : 1;
            }
            poses[pose].draw(vp, a.tx(), a.ty(), a.tz(), c.tx(), c.tz(), 0.015f * (float) Math.sin(t * 2.2), frameAt(pose, nowMs));
            // the arrow over the part of the bed this step is about
            JSONObject st = step();
            String part = st == null ? "" : st.optString("spot"), partName = st == null ? "" : st.optString("spotName", part);
            Anchor sa = part.isEmpty() ? null : spots.get(part);
            if (sa != null && sa.getTrackingState() == TrackingState.TRACKING) {
                Pose sp = sa.getPose();
                arrowSprite.draw(vp, sp.tx(), sp.ty() + 0.08f, sp.tz(), c.tx(), c.tz(), 0.05f * (float) Math.abs(Math.sin(t * 3.0)));
                setHint("Follow the arrow to your " + partName + "!");
                pointAt(vp, sp.tx(), sp.ty() + 0.15f, sp.tz());
                return;
            }
            if (!part.isEmpty() && spots.isEmpty() && detector != null) {
                setHint("Point the camera at your bed so Popo can show you the " + partName);
                pointAt(vp, a.tx(), a.ty() + 0.3f, a.tz());
                return;
            }
            setHint(foundLabel != null ? (foundLabel.equalsIgnoreCase(targets.isEmpty() ? "" : targets.get(0)) ? "Popo found your " + targetName + "! Go there and do the step." : "Popo is by the " + foundLabel + ". Go there and do the step!") : "Popo is waiting there. Go and do the step!");
            pointAt(vp, a.tx(), a.ty() + 0.3f, a.tz());
        } catch (Exception e) {
            Log.w(TAG, "frame", e);
        }
    }

    /** Pins each part of the bed to the real world, on whatever surface is at that point (the bed top). */
    private void placeSpots(Frame frame, java.util.Map<String, float[]> raw) {
        float guess = 2.0f;
        if (anchor != null) {
            Pose a = anchor.getPose(), c = frame.getCamera().getPose();
            float dx = a.tx() - c.tx(), dy = a.ty() - c.ty(), dz = a.tz() - c.tz();
            guess = Math.max(0.6f, (float) Math.sqrt(dx * dx + dy * dy + dz * dz));
        }
        for (java.util.Map.Entry<String, float[]> e : raw.entrySet()) {
            float[] v = new float[2];
            frame.transformCoordinates2d(Coordinates2d.IMAGE_PIXELS, e.getValue(), Coordinates2d.VIEW, v);
            Anchor made = null;
            for (HitResult hit : frame.hitTest(v[0], v[1])) { made = hit.createAnchor(); break; }
            if (made == null) for (HitResult hit : frame.hitTestInstantPlacement(v[0], v[1], guess)) { made = hit.createAnchor(); break; }
            if (made != null) spots.put(e.getKey(), made);
        }
    }

    /** A pink arrow pointing down, drawn here so no picture file is needed. */
    private static Bitmap arrowBitmap() {
        Bitmap b = Bitmap.createBitmap(256, 320, Bitmap.Config.ARGB_8888);
        android.graphics.Canvas cv = new android.graphics.Canvas(b);
        android.graphics.Path p = new android.graphics.Path();
        p.moveTo(88, 16); p.lineTo(168, 16); p.lineTo(168, 170); p.lineTo(236, 170);
        p.lineTo(128, 304); p.lineTo(20, 170); p.lineTo(88, 170); p.close();
        android.graphics.Paint fill = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        fill.setColor(Color.rgb(255, 92, 168));
        android.graphics.Paint line = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        line.setColor(Color.WHITE);
        line.setStyle(android.graphics.Paint.Style.STROKE);
        line.setStrokeWidth(14);
        line.setStrokeJoin(android.graphics.Paint.Join.ROUND);
        cv.drawPath(p, fill);
        cv.drawPath(p, line);
        return b;
    }

    /** Left-right position of a point on screen: -1 (far left) to 1 (far right); a point behind the camera counts as the opposite side. */
    private static float ndcX(float[] vp, float x, float y, float z) {
        float[] v = {x, y, z, 1}, o = new float[4];
        Matrix.multiplyMV(o, 0, vp, 0, v, 0);
        float nx = o[0] / Math.abs(o[3]);
        return o[3] <= 0 ? -nx : nx;
    }

    /** Which picture of an animated pose to show right now. */
    private int frameAt(int pose, long ms) {
        int total = 0;
        for (int d : POSE_MS[pose]) total += d;
        long t = ms % total;
        for (int i = 0; i < POSE_MS[pose].length; i++) { if (t < POSE_MS[pose][i]) return i; t -= POSE_MS[pose][i]; }
        return 0;
    }

    private void placePopo(Frame frame, MotionEvent tap) { placeAt(frame, tap.getX(), tap.getY(), 1.5f); foundLabel = null; }

    private void placeAt(Frame frame, float x, float y, float guess) {
        for (HitResult hit : frame.hitTest(x, y)) {
            Trackable tr = hit.getTrackable();
            if (tr instanceof Plane && ((Plane) tr).getType() == Plane.Type.HORIZONTAL_UPWARD_FACING
                    && ((Plane) tr).isPoseInPolygon(hit.getHitPose())) {
                if (anchor != null) anchor.detach();
                anchor = hit.createAnchor();
                return;
            }
        }
        // no floor found yet: guess about 1.5 m away; ARCore corrects the spot as it learns the room
        for (HitResult hit : frame.hitTestInstantPlacement(x, y, guess)) {
            if (anchor != null) anchor.detach();
            anchor = hit.createAnchor();
            return;
        }
    }

    /** A few times a second: look at the camera picture for the target thing; when seen, put Popo at its foot. */
    private void lookForTarget(Frame frame) {
        java.util.Map<String, float[]> ps = pendingSpots;
        if (ps != null) { pendingSpots = null; placeSpots(frame, ps); }
        float[] raw = foundRaw;
        if (raw != null) {
            foundRaw = null;
            float[] view = new float[2];
            frame.transformCoordinates2d(Coordinates2d.IMAGE_PIXELS, raw, Coordinates2d.VIEW, view);
            placeAt(frame, view[0], view[1], 2.0f);
            if (anchor != null) runOnUiThread(() -> { try { gl.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM); } catch (Exception ignored) { } });
            return;
        }
        long now = System.currentTimeMillis();
        if (detector == null || busy || now - lastLook < 450) return;
        lastLook = now;
        Bitmap bmp;
        int w, h;
        try (Image img = frame.acquireCameraImage()) {
            w = img.getWidth();
            h = img.getHeight();
            bmp = toBitmap(img);
        } catch (Exception e) { return; }
        if (bmp == null) return;
        busy = true;
        final int deg = sensorDeg, fw = w, fh = h;
        // the main thing (the bed) first; after 4 seconds without it, any of the other everyday things will do
        final boolean anyThing = now - startedAt > 4000 && anchor == null;
        worker.execute(() -> {
            try {
                android.graphics.Matrix m = new android.graphics.Matrix();
                m.postRotate(deg);
                Bitmap up = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
                ObjectDetector d = detector;
                if (d == null) return;
                List<Detection> res = d.detect(TensorImage.fromBitmap(up));
                Detection best = null;
                float bestScore = 0;
                for (Detection det : res) {
                    if (det.getCategories().isEmpty()) continue;
                    String label = det.getCategories().get(0).getLabel().toLowerCase();
                    float sc = det.getCategories().get(0).getScore();
                    int rank = targets.indexOf(label);
                    if (rank < 0 || (rank > 0 && !anyThing)) continue;
                    float value = sc + (rank == 0 ? 1f : 0f); // the main thing always wins when it is in view
                    if (value > bestScore) { best = det; bestScore = value; }
                }
                boolean isBed = best != null && targets.indexOf(best.getCategories().get(0).getLabel().toLowerCase()) == 0;
                if (isBed && wantSpots && spots.isEmpty() && pendingSpots == null) {
                    android.graphics.RectF r = best.getBoundingBox();
                    java.util.Map<String, float[]> m2 = new java.util.HashMap<>();
                    for (java.util.Map.Entry<String, float[]> e : PARTS.entrySet()) {
                        float ux = r.left + r.width() * e.getValue()[0], uy = r.top + r.height() * e.getValue()[1];
                        m2.put(e.getKey(), unrotate(ux, uy, deg, fw, fh));
                    }
                    pendingSpots = m2;
                }
                if (best != null && anchor == null) {
                    // the floor just in front of the thing: bottom middle of its box, in the upright picture
                    float ux = best.getBoundingBox().centerX(), uy = Math.min(best.getBoundingBox().bottom, up.getHeight() - 1) - 4;
                    foundLabel = best.getCategories().get(0).getLabel();
                    foundRaw = unrotate(ux, uy, deg, fw, fh);
                }
            } catch (Throwable e) {
                Log.w(TAG, "detect", e);
            } finally { busy = false; }
        });
    }

    /** Point in the upright picture → point in the camera's own (sideways) picture. */
    private static float[] unrotate(float x, float y, int deg, int w, int h) {
        switch ((deg % 360 + 360) % 360) {
            case 90: return new float[]{y, h - 1 - x};
            case 180: return new float[]{w - 1 - x, h - 1 - y};
            case 270: return new float[]{w - 1 - y, x};
            default: return new float[]{x, y};
        }
    }

    /** ARCore camera picture (YUV) → Bitmap. */
    private static Bitmap toBitmap(Image img) {
        int w = img.getWidth(), h = img.getHeight();
        byte[] nv21 = new byte[w * h * 3 / 2];
        Image.Plane[] pl = img.getPlanes();
        ByteBuffer yb = pl[0].getBuffer();
        int yRow = pl[0].getRowStride(), pos = 0;
        for (int r = 0; r < h; r++) { yb.position(r * yRow); yb.get(nv21, pos, w); pos += w; }
        ByteBuffer ub = pl[1].getBuffer(), vb = pl[2].getBuffer();
        int uvRow = pl[1].getRowStride(), uvPix = pl[1].getPixelStride();
        for (int r = 0; r < h / 2; r++) {
            for (int c = 0; c < w / 2; c++) {
                int i = r * uvRow + c * uvPix;
                nv21[pos++] = vb.get(i);
                nv21[pos++] = ub.get(i);
            }
        }
        YuvImage yuv = new YuvImage(nv21, ImageFormat.NV21, w, h, null);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        yuv.compressToJpeg(new Rect(0, 0, w, h), 80, out);
        byte[] jpg = out.toByteArray();
        return BitmapFactory.decodeByteArray(jpg, 0, jpg.length);
    }

    /** When Popo is off screen, an arrow at the edge shows which way to turn. */
    private void pointAt(float[] vp, float x, float y, float z) {
        float[] v = {x, y, z, 1}, o = new float[4];
        Matrix.multiplyMV(o, 0, vp, 0, v, 0);
        boolean behind = o[3] <= 0;
        float nx = o[0] / Math.abs(o[3]), ny = o[1] / Math.abs(o[3]);
        if (behind) { nx = -nx; ny = -ny; }
        if (!behind && Math.abs(nx) < 0.9f && Math.abs(ny) < 0.9f) { hideArrow(); return; }
        float ang = (float) Math.toDegrees(Math.atan2(-ny, nx));
        float len = Math.max(Math.abs(nx), Math.abs(ny));
        float ex = nx / len * 0.75f, ey = ny / len * 0.6f;
        final float px = ex * viewW / 2f, py = -ey * viewH / 2f, rot = ang;
        runOnUiThread(() -> {
            arrow.setVisibility(View.VISIBLE);
            arrow.setTranslationX(px);
            arrow.setTranslationY(py);
            arrow.setRotation(rot);
        });
        setHint("Turn this way!");
    }

    private void hideArrow() {
        runOnUiThread(() -> { if (arrow.getVisibility() != View.GONE) arrow.setVisibility(View.GONE); });
    }

    // ---------- GL helpers ----------
    private static int program(String vs, String fs) {
        int p = GLES20.glCreateProgram();
        GLES20.glAttachShader(p, shader(GLES20.GL_VERTEX_SHADER, vs));
        GLES20.glAttachShader(p, shader(GLES20.GL_FRAGMENT_SHADER, fs));
        GLES20.glLinkProgram(p);
        return p;
    }

    private static int shader(int type, String src) {
        int s = GLES20.glCreateShader(type);
        GLES20.glShaderSource(s, src);
        GLES20.glCompileShader(s);
        return s;
    }

    private static FloatBuffer floats(int n) {
        return ByteBuffer.allocateDirect(n * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
    }

    /** The camera picture, full screen. */
    private static class Background {
        int tex, prog, aPos, aUv;
        final FloatBuffer quad = floats(8), uv = floats(8);

        void create() {
            int[] t = new int[1];
            GLES20.glGenTextures(1, t, 0);
            tex = t[0];
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
            quad.put(new float[]{-1, -1, 1, -1, -1, 1, 1, 1}).position(0);
            prog = program(
                "attribute vec4 a_Pos; attribute vec2 a_Uv; varying vec2 v_Uv; void main(){ gl_Position = a_Pos; v_Uv = a_Uv; }",
                "#extension GL_OES_EGL_image_external : require\nprecision mediump float; varying vec2 v_Uv; uniform samplerExternalOES u_Tex; void main(){ gl_FragColor = texture2D(u_Tex, v_Uv); }");
            aPos = GLES20.glGetAttribLocation(prog, "a_Pos");
            aUv = GLES20.glGetAttribLocation(prog, "a_Uv");
        }

        void draw(Frame f) {
            if (f.hasDisplayGeometryChanged()) {
                quad.position(0);
                uv.position(0);
                f.transformCoordinates2d(Coordinates2d.OPENGL_NORMALIZED_DEVICE_COORDINATES, quad, Coordinates2d.TEXTURE_NORMALIZED, uv);
                quad.position(0);
                uv.position(0);
            }
            if (f.getTimestamp() == 0) return;
            GLES20.glDisable(GLES20.GL_DEPTH_TEST);
            GLES20.glDepthMask(false);
            GLES20.glUseProgram(prog);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex);
            GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, quad);
            GLES20.glVertexAttribPointer(aUv, 2, GLES20.GL_FLOAT, false, 0, uv);
            GLES20.glEnableVertexAttribArray(aPos);
            GLES20.glEnableVertexAttribArray(aUv);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
            GLES20.glDisableVertexAttribArray(aPos);
            GLES20.glDisableVertexAttribArray(aUv);
            GLES20.glDepthMask(true);
        }
    }

    /** 2D Popo standing on the floor, turned to face the camera. */
    private static class Sprite {
        int[] texs = new int[0];
        int prog, aPos, aUv, uVp;
        float aspect = 1;
        final FloatBuffer pos = floats(12), uv = floats(8);

        /** One picture, or several frames of an animation. */
        void create(Bitmap... bmps) {
            if (bmps.length == 0 || bmps[0] == null) return;
            aspect = bmps[0].getHeight() / (float) bmps[0].getWidth();
            texs = new int[bmps.length];
            GLES20.glGenTextures(bmps.length, texs, 0);
            for (int i = 0; i < bmps.length; i++) {
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texs[i]);
                GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
                GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
                GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
                GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
                GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bmps[i], 0);
                bmps[i].recycle();
            }
            uv.put(new float[]{0, 1, 1, 1, 0, 0, 1, 0}).position(0);
            prog = program(
                "uniform mat4 u_Vp; attribute vec3 a_Pos; attribute vec2 a_Uv; varying vec2 v_Uv; void main(){ gl_Position = u_Vp * vec4(a_Pos, 1.0); v_Uv = a_Uv; }",
                "precision mediump float; varying vec2 v_Uv; uniform sampler2D u_Tex; void main(){ gl_FragColor = texture2D(u_Tex, v_Uv); }");
            aPos = GLES20.glGetAttribLocation(prog, "a_Pos");
            aUv = GLES20.glGetAttribLocation(prog, "a_Uv");
            uVp = GLES20.glGetUniformLocation(prog, "u_Vp");
        }

        void draw(float[] vp, float x, float y, float z, float cx, float cz, float bob) { draw(vp, x, y, z, cx, cz, bob, 0); }

        void draw(float[] vp, float x, float y, float z, float cx, float cz, float bob, int frame) {
            if (texs.length == 0) return;
            int tex = texs[Math.min(frame, texs.length - 1)];
            float w = 0.42f, h = w * aspect;
            // turn to face the camera around the up axis
            float dx = cx - x, dz = cz - z, len = (float) Math.sqrt(dx * dx + dz * dz);
            if (len < 1e-4f) { dx = 0; dz = 1; len = 1; }
            float rx = dz / len * w / 2, rz = -dx / len * w / 2;
            float b = y + bob;
            pos.position(0);
            pos.put(new float[]{x - rx, b, z - rz, x + rx, b, z + rz, x - rx, b + h, z - rz, x + rx, b + h, z + rz}).position(0);
            GLES20.glEnable(GLES20.GL_BLEND);
            GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA);
            GLES20.glUseProgram(prog);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, tex);
            GLES20.glUniformMatrix4fv(uVp, 1, false, vp, 0);
            GLES20.glVertexAttribPointer(aPos, 3, GLES20.GL_FLOAT, false, 0, pos);
            GLES20.glVertexAttribPointer(aUv, 2, GLES20.GL_FLOAT, false, 0, uv);
            GLES20.glEnableVertexAttribArray(aPos);
            GLES20.glEnableVertexAttribArray(aUv);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
            GLES20.glDisableVertexAttribArray(aPos);
            GLES20.glDisableVertexAttribArray(aUv);
            GLES20.glDisable(GLES20.GL_BLEND);
        }
    }
}
