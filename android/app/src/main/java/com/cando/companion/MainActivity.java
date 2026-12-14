package com.cando.companion;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CandoArPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
