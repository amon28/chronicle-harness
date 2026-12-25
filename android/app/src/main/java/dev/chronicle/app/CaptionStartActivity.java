package dev.chronicle.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

import androidx.annotation.RequiresApi;

/**
 * The tile was tapped (decision 654). Nothing of its own to see: Android's questions come over the app in front, then the
 * captions run. What only the page can do – a missing model, the box not allowed yet, a translation while Chronicle is
 * closed – is done there: it is opened, starts them, and goes away again.
 */
@RequiresApi(29)
public class CaptionStartActivity extends Activity {
    private static final int SOUND = 1, CAPTURE = 2;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) return; // made anew under Android's question: its answer still comes
        if (CaptionService.wanted) {
            finish();
            return;
        }
        CaptionStart s = CaptionStart.last(this);
        if (!s.ready(this) || (s.needsPage() && !CaptionPlugin.open())) {
            CaptionPlugin.asked = true;
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("chronicle://captions")).setClass(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
            finish();
        } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) ask();
        else requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, SOUND);
    }

    private void ask() {
        startActivityForResult(CaptionStart.question(this), CAPTURE);
    }

    private void bye(String why) {
        if (!why.isEmpty()) Toast.makeText(this, "Live captions: " + why, Toast.LENGTH_LONG).show();
        finish();
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] names, int[] results) {
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) ask();
        else bye(results.length == 0 ? "" : CaptionPlugin.NO_SOUND);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != CAPTURE) return;
        if (result != RESULT_OK || data == null) bye("");
        else bye(CaptionStart.last(this).begin(this, result, data));
    }
}
