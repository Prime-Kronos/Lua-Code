import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const javaDir = path.join(root, 'android/app/src/main/java/app/yupikx/cinema');
fs.mkdirSync(javaDir, { recursive: true });
fs.writeFileSync(path.join(javaDir, 'MainActivity.java'), `package app.yupikx.cinema;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onBackPressed() {
        if (getBridge() != null && getBridge().getWebView() != null
                && getBridge().getWebView().canGoBack()) {
            getBridge().getWebView().evaluateJavascript("history.back()", null);
            return;
        }
        super.onBackPressed();
    }
}
`);

const res = path.join(root, 'android/app/src/main/res');
const vectorDir = path.join(res, 'drawable');
const adaptiveDir = path.join(res, 'mipmap-anydpi-v26');
fs.mkdirSync(vectorDir, { recursive: true });
fs.mkdirSync(adaptiveDir, { recursive: true });
fs.writeFileSync(path.join(vectorDir, 'ic_yupikx_foreground.xml'), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
    <path android:fillColor="#E51B2B" android:pathData="M0,0h108v108h-108z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M22,26h12l20,25 20,-25h12L60,60v22H48V60z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M73,66h13v16H73z"/>
</vector>
`);
fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher.xml'), `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/yupikx_launcher_background"/>
    <foreground android:drawable="@drawable/ic_yupikx_foreground"/>
</adaptive-icon>
`);
const valuesDir = path.join(res, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
const colorsFile = path.join(valuesDir, 'yupikx_colors.xml');
fs.writeFileSync(colorsFile, `<?xml version="1.0" encoding="utf-8"?>
<resources><color name="yupikx_launcher_background">#E51B2B</color></resources>
`);
