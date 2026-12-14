package com.cando.companion;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.ar.core.ArCoreApk;

/** Opens Popo's floor AR guide (ArActivity) from the web app. */
@CapacitorPlugin(name = "CandoAR")
public class CandoArPlugin extends Plugin {

    /** Does this phone support ARCore? ARCore can answer "still checking" at first, so ask a few times. */
    @PluginMethod
    public void isSupported(PluginCall call) { check(call, 0); }

    private void check(PluginCall call, int tries) {
        ArCoreApk.Availability a = ArCoreApk.getInstance().checkAvailability(getContext());
        if (a.isTransient() && tries < 10) {
            new Handler(Looper.getMainLooper()).postDelayed(() -> check(call, tries + 1), 200);
            return;
        }
        JSObject r = new JSObject();
        r.put("supported", a.isSupported());
        r.put("status", a.name());
        call.resolve(r);
    }

    /** Steps come in as JSON: [{ num, title, text, gif, audio: [paths] }], plus voice and endAudio. */
    @PluginMethod
    public void start(PluginCall call) {
        Intent i = new Intent(getContext(), ArActivity.class);
        i.putExtra("payload", call.getData().toString());
        startActivityForResult(call, i, "onArResult");
    }

    @ActivityCallback
    private void onArResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        JSArray done = new JSArray();
        boolean finished = false;
        String error = null;
        Intent d = result.getData();
        if (d != null) {
            int[] nums = d.getIntArrayExtra("done");
            if (nums != null) for (int n : nums) done.put(n);
            finished = d.getBooleanExtra("finished", false);
            error = d.getStringExtra("error");
        }
        r.put("done", done);
        r.put("finished", finished);
        if (error != null) r.put("error", error);
        call.resolve(r);
    }
}
