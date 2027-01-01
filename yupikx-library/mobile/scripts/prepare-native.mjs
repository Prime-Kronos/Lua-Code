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
const valuesDir = path.join(res, 'values');
const adaptiveDir = path.join(res, 'mipmap-anydpi-v26');
const drawableDir = path.join(res, 'drawable-nodpi');
fs.mkdirSync(valuesDir, { recursive: true });
fs.mkdirSync(adaptiveDir, { recursive: true });
fs.mkdirSync(drawableDir, { recursive: true });

const sharp = (await import('sharp')).default;
const assetsDir = path.join(root, 'assets');
const logoPath = path.join(assetsDir, 'yupikx-logo.jpg');
const logoB64Path = path.join(assetsDir, 'yupikx-logo.jpg.b64');
if (!fs.existsSync(logoPath) && fs.existsSync(logoB64Path)) {
  fs.writeFileSync(logoPath, Buffer.from(fs.readFileSync(logoB64Path, 'utf8').trim(), 'base64'));
}
if (!fs.existsSync(logoPath)) throw new Error('Missing official Yupikx logo asset');
const logo = sharp(logoPath, { failOn: 'none' }).rotate();
const padded = (size, ratio = 0.88) => logo.clone().resize(Math.round(size * ratio), Math.round(size * ratio), { fit: 'contain', background: '#ffffff' }).extend({
  top: Math.round(size * (1-ratio)/2), bottom: Math.round(size * (1-ratio)/2),
  left: Math.round(size * (1-ratio)/2), right: Math.round(size * (1-ratio)/2), background: '#ffffff'
});
await padded(512, 0.70).png().toFile(path.join(drawableDir, 'ic_yupikx_foreground.png'));
for (const [density, size] of [['mdpi',48],['hdpi',72],['xhdpi',96],['xxhdpi',144],['xxxhdpi',192]]) {
  const dir = path.join(res, 'mipmap-' + density);
  fs.mkdirSync(dir, { recursive: true });
  await padded(size, 0.88).png().toFile(path.join(dir, 'ic_launcher.png'));
  await padded(size, 0.88).png().toFile(path.join(dir, 'ic_launcher_round.png'));
}
const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/yupikx_launcher_background"/>\n    <foreground android:drawable="@drawable/ic_yupikx_foreground"/>\n</adaptive-icon>\n';
fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher.xml'), adaptive);
fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher_round.xml'), adaptive);
fs.writeFileSync(path.join(valuesDir, 'yupikx_colors.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="yupikx_launcher_background">#FFFFFF</color></resources>\n');

const svg = await padded(1024, 0.88).png().toBuffer();
const iosIconDir = path.join(root, 'ios/App/App/Assets.xcassets/AppIcon.appiconset');
fs.mkdirSync(iosIconDir, { recursive: true });
await sharp(svg).png().toFile(path.join(iosIconDir, 'AppIcon-1024.png'));
fs.writeFileSync(path.join(iosIconDir, 'Contents.json'), JSON.stringify({
  images: [{ filename: 'AppIcon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
  info: { author: 'xcode', version: 1 }
}, null, 2));
