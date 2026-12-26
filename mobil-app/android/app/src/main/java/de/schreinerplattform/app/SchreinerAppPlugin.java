package de.schreinerplattform.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Kleine Brücke zwischen Plattform und App: Firmenserver merken/wechseln und Drucken
 * (window.print() kann die Android-WebView nicht von selbst).
 */
@CapacitorPlugin(name = "SchreinerApp")
public class SchreinerAppPlugin extends Plugin {

    private static final String ABLAGE = "schreiner-app";
    private static final String SCHLUESSEL = "adresse";

    static String adresse(Context c) {
        String a = c.getSharedPreferences(ABLAGE, Context.MODE_PRIVATE).getString(SCHLUESSEL, null);
        return a == null || a.isEmpty() ? null : a;
    }

    private static boolean gueltig(String a) {
        if (a == null) return false;
        Uri u = Uri.parse(a);
        return "https".equals(u.getScheme()) && u.getHost() != null && !u.getHost().isEmpty();
    }

    @PluginMethod
    public void lesen(PluginCall call) {
        JSObject r = new JSObject();
        String a = adresse(getContext());
        r.put("adresse", a == null ? "" : a);
        r.put("plattform", "android");
        try {
            r.put("version", getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName);
        } catch (Exception f) {
            r.put("version", "");
        }
        call.resolve(r);
    }

    @PluginMethod
    public void setzen(PluginCall call) {
        String a = call.getString("adresse");
        if (!gueltig(a)) {
            call.reject("Bitte eine Adresse mit https:// angeben.");
            return;
        }
        // Nur der Startbildschirm und die Fehlerseite (in der App, https://localhost) dürfen die Adresse setzen,
        // nicht die Seite eines Servers: sonst könnte eine fremde Seite die App dauerhaft umleiten.
        getActivity().runOnUiThread(() -> {
            String jetzt = getBridge().getWebView().getUrl();
            String host = jetzt == null ? null : Uri.parse(jetzt).getHost();
            if (!"localhost".equals(host)) {
                call.reject("Nur vom Startbildschirm der App aus möglich.");
                return;
            }
            speichern(a);
            call.resolve();
            neuStarten();
        });
    }

    @PluginMethod
    public void vergessen(PluginCall call) {
        speichern(null);
        call.resolve();
        neuStarten();
    }

    @PluginMethod
    public void drucken(PluginCall call) {
        Activity a = getActivity();
        String titel = call.getString("titel", "Schreiner-Plattform");
        a.runOnUiThread(() -> {
            try {
                PrintManager pm = (PrintManager) a.getSystemService(Context.PRINT_SERVICE);
                PrintDocumentAdapter adapter = getBridge().getWebView().createPrintDocumentAdapter(titel);
                pm.print(titel, adapter, new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
                call.resolve();
            } catch (Exception f) {
                call.reject("Drucken nicht möglich: " + f.getMessage());
            }
        });
    }

    private void speichern(String a) {
        SharedPreferences.Editor e = getContext().getSharedPreferences(ABLAGE, Context.MODE_PRIVATE).edit();
        if (a == null) e.remove(SCHLUESSEL);
        else e.putString(SCHLUESSEL, a);
        e.commit();
    }

    private void neuStarten() {
        Activity a = getActivity();
        a.getWindow().getDecorView().postDelayed(a::recreate, 150);
    }
}
