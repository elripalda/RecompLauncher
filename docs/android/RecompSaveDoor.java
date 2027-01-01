/*
 * RecompLauncher save door, version 2.
 *
 * Android keeps an app's own folders (its internal storage and Android/data) away from every other
 * app, so a launcher can't back up saves kept there. This file opens a small door to the save
 * folders you name, for the launchers the player allows. RecompLauncher (its own package, signed
 * with its own key) is allowed from the start. Any other launcher asks once: your game shows
 * "Allow" or "Don't Allow", and the answer is kept with that launcher's signing key. Anything
 * else gets nothing. Players then get cloud saves (and phone + PC saves, if you want) in the
 * launcher they use, without setting anything up.
 *
 * Copy this file into your app unchanged, at src/main/java/com/recomplauncher/savedoor/, and add the
 * <provider> and <activity> from docs/DEVELOPERS.md ("Save door") to your AndroidManifest.xml.
 * Nothing else in your app changes. It needs no permission and no library.
 *
 * https://github.com/elripalda/RecompLauncher/blob/main/docs/DEVELOPERS.md
 */
package com.recomplauncher.savedoor;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.text.TextUtils;
import android.view.MotionEvent;
import android.view.View;
import android.widget.Button;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;

public final class RecompSaveDoor extends ContentProvider {
    public static final int VERSION = 2;

    // What another launcher sends (with startActivityForResult, to your package) to ask the player.
    public static final String ACTION_ALLOW = "com.recomplauncher.savedoor.ALLOW";

    private static final String LAUNCHER = "com.recomplauncher.app";
    // SHA-256 of the certificate RecompLauncher's releases are signed with.
    private static final String LAUNCHER_CERT = "d8da33070e8d7a714ec7fc5af25bec00656410276c8b9b9d7d13e7996cace3c5";
    // The <meta-data> under the <provider> that names the save folders.
    private static final String PLACES = "recomplauncher.saves";
    // Optional <meta-data>: more launchers you allow from the start, "package=sha256;...". It can
    // only add launchers, never keep one out that the player allowed.
    private static final String ALSO_ALLOWED = "recomplauncher.saves.launchers";
    // Where the player's answers are kept. In the no-backup folder, so Android's own backup never
    // carries them to another phone, and never through the door itself (see fileOf).
    private static final String ANSWERS = "recomplauncher-savedoor.properties";
    // After "Don't Allow", the same launcher isn't asked again for a day, so it can't nag.
    private static final long QUIET_AFTER_NO = 24L * 60 * 60 * 1000;
    // After any showing of the window (Back included), a minute before it shows again, so a
    // launcher can't open it in a loop until a tap lands on Allow.
    private static final long QUIET_AFTER_ASK = 60L * 1000;
    // How long Allow stays off after the window shows, as on Android's own permission screens, so a
    // tap or a held button meant for the launcher can't land on it.
    private static final long ALLOW_WAIT = 1000;
    // The app's own folders under its private folder that are never a save: settings, databases,
    // caches, code. Writing there would change the game, not its saves, so the door never reaches
    // them, even when a game names {data}.
    private static final String[] NOT_SAVES = {"shared_prefs", "databases", "code_cache", "cache", "no_backup", "app_webview", "lib"};
    // A save folder is never this big; a list past it is refused rather than cut short, so a
    // backup is never missing files without anyone knowing.
    private static final int MOST_FILES = 4000;
    private static final int DEEPEST = 24;
    private static final String PART = ".rl-part";

    @Override
    public boolean onCreate() {
        return true;
    }

    // ---------- who may ask ----------

    // The app asking, as Android vouches for it (checked against the caller's user id), or null.
    private String caller() {
        try {
            return getCallingPackage();
        } catch (SecurityException e) {
            return null;
        }
    }

    private boolean callerAllowed() {
        String pkg = caller();
        return pkg != null && allowed(getContext(), pkg);
    }

    private void mustBeAllowed() {
        if (!callerAllowed()) {
            throw new SecurityException("The player hasn't allowed this launcher. Ask first: " + ACTION_ALLOW);
        }
    }

    // A launcher may use the door when it's RecompLauncher signed with its own key, one the
    // developer listed, or one the player allowed, still signed with the key it had then. A
    // different app reusing an allowed package name has another key, so it gets nothing.
    static boolean allowed(Context c, String pkg) {
        if (pkg.equals(c.getPackageName())) {
            return false;
        }
        // RecompLauncher's name is only ever let in with RecompLauncher's key: a copy signed by
        // someone else is never asked about and never allowed.
        if (LAUNCHER.equals(pkg)) {
            return signedWith(c, pkg, LAUNCHER_CERT);
        }
        String listed = alsoAllowed(c, pkg);
        if (listed != null && signedWith(c, pkg, listed)) {
            return true;
        }
        String answered = Answers.read(c).getProperty("ok:" + pkg);
        return answered != null && signedWith(c, pkg, answered);
    }

    // The developer's own extra launchers, from the provider's <meta-data>.
    private static String alsoAllowed(Context c, String pkg) {
        String spec;
        try {
            ProviderInfo info = c.getPackageManager().getProviderInfo(new ComponentName(c, RecompSaveDoor.class), PackageManager.GET_META_DATA);
            spec = info.metaData == null ? null : info.metaData.getString(ALSO_ALLOWED);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
        if (spec == null) {
            return null;
        }
        for (String one : spec.split("[;\\n]")) {
            String[] kv = one.trim().split("=");
            if (kv.length != 2 || !kv[0].trim().equals(pkg)) {
                continue;
            }
            // keytool prints the certificate with colons (AB:CD:...); both forms are taken.
            String cert = kv[1].trim().replace(":", "").toLowerCase();
            if (cert.matches("[0-9a-f]{64}")) {
                return cert;
            }
        }
        return null;
    }

    // Whether the installed app is signed with this certificate (SHA-256, hex). Android 9 and up
    // also accept an earlier key the app has rotated away from, as Android itself does.
    private static boolean signedWith(Context c, String pkg, String certHex) {
        PackageManager pm = c.getPackageManager();
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                return pm.hasSigningCertificate(pkg, fromHex(certHex), PackageManager.CERT_INPUT_SHA256);
            }
            String now = signerOf(c, pkg);
            return certHex.equals(now);
        } catch (Exception e) {
            return false;
        }
    }

    // The one certificate an app is signed with now, SHA-256 in hex. Null when there's more than one
    // signer: we can't say which one the player trusts.
    static String signerOf(Context c, String pkg) {
        PackageManager pm = c.getPackageManager();
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                SigningInfo si = info.signingInfo;
                if (si == null || si.hasMultipleSigners()) {
                    return null;
                }
                Signature[] now = si.getApkContentsSigners();
                return now == null || now.length != 1 ? null : sha256(now[0].toByteArray());
            }
            @SuppressWarnings("deprecation")
            PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
            @SuppressWarnings("deprecation")
            Signature[] sigs = info.signatures;
            return sigs == null || sigs.length != 1 ? null : sha256(sigs[0].toByteArray());
        } catch (Exception e) {
            return null;
        }
    }

    // ---------- for your game's settings ----------

    // The launchers the player allowed (package names). Show them in your settings if you like, with
    // forget() to take one back. RecompLauncher and the ones you list aren't here: they're always
    // allowed.
    public static List<String> allowedLaunchers(Context c) {
        List<String> out = new ArrayList<>();
        for (String key : Answers.read(c).stringPropertyNames()) {
            if (key.startsWith("ok:")) {
                out.add(key.substring(3));
            }
        }
        return out;
    }

    // Takes back the player's answer for a launcher, yes or no. It's asked again next time. For
    // your game's settings; a launcher taking back its own access goes through dropAccess.
    public static void forget(Context c, String pkg) {
        synchronized (Answers.LOCK) {
            Properties p = Answers.read(c);
            p.remove("ok:" + pkg);
            p.remove("no:" + pkg);
            p.remove("asked:" + pkg);
            Answers.write(c, p);
        }
    }

    // A launcher giving up its own access. Only its yes goes: a "Don't Allow" and the wait after a
    // showing stay, so a turned-down launcher can't clear them and ask again at once.
    static void dropAccess(Context c, String pkg) {
        synchronized (Answers.LOCK) {
            Properties p = Answers.read(c);
            p.remove("ok:" + pkg);
            Answers.write(c, p);
        }
    }

    // ---------- the player's answers ----------

    static final class Answers {
        static final Object LOCK = new Object();

        static File file(Context c) {
            return new File(c.getNoBackupFilesDir(), ANSWERS);
        }

        static Properties read(Context c) {
            Properties p = new Properties();
            File f = file(c);
            if (!f.isFile()) {
                return p;
            }
            try (InputStream in = new FileInputStream(f)) {
                p.load(in);
            } catch (IOException e) {
                // Unreadable answers count as none: launchers ask again, nobody gets in.
                return new Properties();
            }
            return p;
        }

        // Written whole to a temporary file, then moved over the old one, so a crash never leaves
        // half an answer.
        // Whether it was saved: a yes that wasn't kept is no yes.
        static boolean write(Context c, Properties p) {
            File f = file(c);
            File tmp = new File(f.getPath() + PART);
            try (OutputStream out = new FileOutputStream(tmp)) {
                p.store(out, null);
            } catch (IOException e) {
                tmp.delete();
                return false;
            }
            if (!tmp.renameTo(f)) {
                tmp.delete();
                return false;
            }
            return true;
        }

        static boolean yes(Context c, String pkg, String cert) {
            synchronized (LOCK) {
                Properties p = read(c);
                p.setProperty("ok:" + pkg, cert);
                p.remove("no:" + pkg);
                return write(c, p);
            }
        }

        static void no(Context c, String pkg) {
            synchronized (LOCK) {
                Properties p = read(c);
                p.remove("ok:" + pkg);
                p.setProperty("no:" + pkg, String.valueOf(System.currentTimeMillis()));
                write(c, p);
            }
        }

        // Kept before the window shows, so even Back or a killed window counts.
        static boolean asked(Context c, String pkg) {
            synchronized (LOCK) {
                Properties p = read(c);
                p.setProperty("asked:" + pkg, String.valueOf(System.currentTimeMillis()));
                return write(c, p);
            }
        }

        static boolean saidNoLately(Context c, String pkg) {
            return within(read(c).getProperty("no:" + pkg), QUIET_AFTER_NO);
        }

        static boolean askedLately(Context c, String pkg) {
            return within(read(c).getProperty("asked:" + pkg), QUIET_AFTER_ASK);
        }

        private static boolean within(String at, long span) {
            if (at == null) {
                return false;
            }
            try {
                long when = Long.parseLong(at);
                long now = System.currentTimeMillis();
                return now >= when && now - when < span;
            } catch (NumberFormatException e) {
                return false;
            }
        }
    }

    // ---------- asking the player ----------

    // A launcher that isn't allowed yet starts this with startActivityForResult (action
    // ACTION_ALLOW, your package). Android tells it who's asking (getCallingActivity), which no app
    // can fake. It answers RESULT_OK when the launcher may use the door, RESULT_CANCELED when not.
    //
    // The window's texts can be translated: add string resources with these names to your app and
    // they're used instead of the English ones. recompsavedoor_title ("Let %1$s Use Your Saves?"),
    // recompsavedoor_text ("%1$s (%2$s) wants to read, replace and delete your %3$s saves to back
    // them up. Only allow it if you installed it and trust it."), recompsavedoor_allow ("Allow"),
    // recompsavedoor_deny ("Don't Allow"). %1$s is the launcher's name, %2$s its package name,
    // %3$s your game's name.
    public static final class Allow extends Activity {
        @Override
        protected void onCreate(Bundle state) {
            super.onCreate(state);
            ComponentName from = getCallingActivity();
            if (from == null) {
                done(false);
                return;
            }
            String pkg = from.getPackageName();
            if (pkg.equals(getPackageName())) {
                done(false);
                return;
            }
            if (allowed(this, pkg)) {
                done(true);
                return;
            }
            // RecompLauncher never asks: anything with its name that got here has another key.
            if (LAUNCHER.equals(pkg)) {
                done(false);
                return;
            }
            if (Answers.saidNoLately(this, pkg) || Answers.askedLately(this, pkg)) {
                done(false);
                return;
            }
            String cert = signerOf(this, pkg);
            if (cert == null) {
                done(false);
                return;
            }
            if (!Answers.asked(this, pkg)) {
                done(false);
                return;
            }
            // The manifest keeps this from restarting on a turn of the phone, so it asks once.
            ask(pkg, cert);
        }

        private void ask(final String pkg, final String cert) {
            PackageManager pm = getPackageManager();
            String launcher = labelOf(pkg);
            String game = safe(getApplicationInfo().loadLabel(pm));
            String title = text("recompsavedoor_title", "Let %1$s Use Your Saves?", launcher);
            String body = text("recompsavedoor_text", "%1$s (%2$s) wants to read, replace and delete your %3$s saves to back them up. Only allow it if you installed it and trust it.", launcher, pkg, game);
            AlertDialog.Builder b = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(title)
                .setMessage(body)
                .setPositiveButton(text("recompsavedoor_allow", "Allow"), new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        done(Answers.yes(Allow.this, pkg, cert));
                    }
                })
                .setNegativeButton(text("recompsavedoor_deny", "Don't Allow"), new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        Answers.no(Allow.this, pkg);
                        done(false);
                    }
                })
                .setOnCancelListener(new DialogInterface.OnCancelListener() {
                    @Override
                    public void onCancel(DialogInterface dialog) {
                        // Back isn't an answer, but the showing was kept (Answers.asked), so it
                        // can't be opened again straight away.
                        done(false);
                    }
                });
            try {
                b.setIcon(pm.getApplicationIcon(pkg));
            } catch (PackageManager.NameNotFoundException e) {
                // No icon; the name and package still show.
            }
            final AlertDialog d = b.create();
            d.setCanceledOnTouchOutside(false);
            d.show();
            guard(d);
        }

        // Allow is the one button that matters, so it's the hard one to press by accident or by a
        // trick: off for a moment, never the default, and deaf to taps that come through another
        // app's window drawn over any part of it.
        private void guard(AlertDialog d) {
            View top = d.getWindow() == null ? null : d.getWindow().getDecorView();
            if (top != null) {
                top.setFilterTouchesWhenObscured(true);
            }
            Button no = d.getButton(DialogInterface.BUTTON_NEGATIVE);
            if (no != null) {
                no.setFocusable(true);
                no.requestFocus();
            }
            final Button yes = d.getButton(DialogInterface.BUTTON_POSITIVE);
            if (yes == null) {
                return;
            }
            yes.setFilterTouchesWhenObscured(true);
            yes.setOnTouchListener(new View.OnTouchListener() {
                @Override
                public boolean onTouch(View v, MotionEvent ev) {
                    return covered(ev);
                }
            });
            yes.setEnabled(false);
            yes.postDelayed(new Runnable() {
                @Override
                public void run() {
                    yes.setEnabled(true);
                }
            }, ALLOW_WAIT);
        }

        private static boolean covered(MotionEvent ev) {
            int flags = ev.getFlags();
            if ((flags & MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0) {
                return true;
            }
            return Build.VERSION.SDK_INT >= 29 && (flags & MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED) != 0;
        }

        // The game's own translation when it has one, else the English text.
        private String text(String name, String english, Object... args) {
            int id = getResources().getIdentifier(name, "string", getPackageName());
            if (id == 0) {
                return String.format(english, args);
            }
            try {
                return getString(id, args);
            } catch (RuntimeException e) {
                return String.format(english, args);
            }
        }

        private String labelOf(String pkg) {
            try {
                ApplicationInfo info = getPackageManager().getApplicationInfo(pkg, 0);
                return safe(info.loadLabel(getPackageManager()));
            } catch (PackageManager.NameNotFoundException e) {
                return pkg;
            }
        }

        // An app's name is whatever its maker typed, so it's made one short line before it's shown:
        // no line breaks or tricks that push the real text out of sight.
        private String safe(CharSequence label) {
            if (Build.VERSION.SDK_INT >= 29) {
                int flags = TextUtils.SAFE_STRING_FLAG_TRIM | TextUtils.SAFE_STRING_FLAG_SINGLE_LINE | TextUtils.SAFE_STRING_FLAG_FIRST_LINE;
                return String.valueOf(TextUtils.makeSafeForPresentation(String.valueOf(label), 500, 0, flags));
            }
            String one = String.valueOf(label).replaceAll("[\\p{Cntrl}\\p{Zl}\\p{Zp}]", " ").trim();
            return one.length() > 50 ? one.substring(0, 50) + "…" : one;
        }

        private void done(boolean ok) {
            setResult(ok ? RESULT_OK : RESULT_CANCELED);
            finish();
        }
    }

    // ---------- the save folders ----------

    // The folders named in the manifest, in order: "{files}/saves;{external}/saves". {files} is the
    // app's internal files folder (where SDL, Godot and LÖVE save by default), {data} the app's whole
    // private folder and {external} its folder in Android/data.
    private List<File> places() {
        Context c = getContext();
        List<File> out = new ArrayList<>();
        String spec;
        try {
            ProviderInfo info = c.getPackageManager().getProviderInfo(new ComponentName(c, RecompSaveDoor.class), PackageManager.GET_META_DATA);
            spec = info.metaData == null ? null : info.metaData.getString(PLACES);
        } catch (PackageManager.NameNotFoundException e) {
            return out;
        }
        if (spec == null) {
            return out;
        }
        for (String one : spec.split("[;\\n]")) {
            File f = place(c, one.trim());
            if (f != null) {
                out.add(f);
            }
        }
        return out;
    }

    private static File place(Context c, String t) {
        File root;
        String rest;
        if (t.startsWith("{files}")) {
            root = c.getFilesDir();
            rest = t.substring(7);
        } else if (t.startsWith("{data}")) {
            root = new File(c.getApplicationInfo().dataDir);
            rest = t.substring(6);
        } else if (t.startsWith("{external}")) {
            root = c.getExternalFilesDir(null);
            rest = t.substring(10);
        } else {
            return null;
        }
        if (root == null) {
            return null;
        }
        File f = root;
        for (String part : rest.split("/")) {
            if (part.isEmpty()) {
                continue;
            }
            if (!plainName(part)) {
                return null;
            }
            f = new File(f, part);
        }
        return f;
    }

    private static boolean plainName(String s) {
        return !s.isEmpty() && !s.equals(".") && !s.equals("..") && s.indexOf('\\') < 0 && s.indexOf('\0') < 0;
    }

    // "<folder number>/<path in it>", as the launcher names a file, to the file. Null for anything
    // that isn't a plain path inside one of the folders.
    private File fileOf(List<String> parts) {
        if (parts.size() < 2) {
            return null;
        }
        List<File> places = places();
        int i;
        try {
            i = Integer.parseInt(parts.get(0));
        } catch (NumberFormatException e) {
            return null;
        }
        if (i < 0 || i >= places.size()) {
            return null;
        }
        File root = places.get(i);
        File f = root;
        for (int k = 1; k < parts.size(); k++) {
            if (!plainName(parts.get(k))) {
                return null;
            }
            f = new File(f, parts.get(k));
        }
        try {
            String top = root.getCanonicalPath() + File.separator;
            String here = f.getCanonicalPath();
            // A link inside the folder can point anywhere; only what is really inside counts.
            if (!here.startsWith(top)) {
                return null;
            }
            // The player's answers are never a save, even under {data}: a launcher must not be able
            // to write itself (or anyone) in.
            return offLimits(here) ? null : f;
        } catch (IOException e) {
            return null;
        }
    }

    // Whether a path is one the door never touches: the player's answers, or one of the app's own
    // folders that aren't saves (NOT_SAVES).
    private boolean offLimits(String canonical) {
        Context c = getContext();
        try {
            String answers = Answers.file(c).getCanonicalPath();
            if (canonical.equals(answers) || canonical.startsWith(answers)) {
                return true;
            }
            String data = new File(c.getApplicationInfo().dataDir).getCanonicalPath();
            for (String name : NOT_SAVES) {
                String off = new File(data, name).getCanonicalPath();
                if (canonical.equals(off) || canonical.startsWith(off + File.separator)) {
                    return true;
                }
            }
            return false;
        } catch (IOException e) {
            return true;
        }
    }

    private File fileOf(String path) {
        if (path == null) {
            return null;
        }
        List<String> parts = new ArrayList<>();
        for (String p : path.split("/", -1)) {
            parts.add(p);
        }
        return fileOf(parts);
    }

    // ---------- what the launcher asks ----------

    @Override
    public Bundle call(String method, String arg, Bundle extras) {
        Bundle out = new Bundle();
        // Anyone may ask whether it's allowed, so a launcher knows to ask the player first. Only
        // an allowed launcher learns more.
        if ("info".equals(method)) {
            boolean ok = callerAllowed();
            out.putInt("version", VERSION);
            out.putBoolean("allowed", ok);
            out.putString("ask", ACTION_ALLOW);
            if (ok) {
                out.putInt("places", places().size());
            }
            return out;
        }
        // A launcher can take back its own access.
        if ("forget".equals(method)) {
            String pkg = caller();
            if (pkg != null) {
                dropAccess(getContext(), pkg);
            }
            out.putBoolean("ok", pkg != null);
            return out;
        }
        mustBeAllowed();
        switch (method) {
            case "list":
                return list();
            case "move":
                return move(arg, extras == null ? null : extras.getString("to"));
            case "delete":
                return delete(arg);
            default:
                return null;
        }
    }

    // Every file in the save folders: its path ("0/slot1.sav"), size and last change.
    private Bundle list() {
        List<String> paths = new ArrayList<>();
        List<Long> sizes = new ArrayList<>();
        List<Long> times = new ArrayList<>();
        List<File> places = places();
        Bundle out = new Bundle();
        for (int i = 0; i < places.size(); i++) {
            File root = places.get(i);
            if (!walk(root, String.valueOf(i), paths, sizes, times, 0)) {
                out.putString("error", "Too many files in " + root.getName());
                return out;
            }
        }
        long[] s = new long[sizes.size()];
        long[] t = new long[times.size()];
        for (int k = 0; k < s.length; k++) {
            s[k] = sizes.get(k);
            t[k] = times.get(k);
        }
        out.putStringArray("files", paths.toArray(new String[0]));
        out.putLongArray("sizes", s);
        out.putLongArray("times", t);
        return out;
    }

    private boolean walk(File dir, String prefix, List<String> paths, List<Long> sizes, List<Long> times, int depth) {
        File[] kids = dir.listFiles();
        if (kids == null) {
            return true;
        }
        if (depth > DEEPEST) {
            return false;
        }
        for (File f : kids) {
            String name = f.getName();
            if (name.endsWith(PART) || isLink(f) || offLimitsFile(f)) {
                continue;
            }
            String path = prefix + "/" + name;
            if (f.isDirectory()) {
                if (!walk(f, path, paths, sizes, times, depth + 1)) {
                    return false;
                }
                continue;
            }
            if (!f.isFile()) {
                continue;
            }
            if (paths.size() >= MOST_FILES) {
                return false;
            }
            paths.add(path);
            sizes.add(f.length());
            times.add(f.lastModified());
        }
        return true;
    }

    private boolean offLimitsFile(File f) {
        try {
            return offLimits(f.getCanonicalPath());
        } catch (IOException e) {
            return true;
        }
    }

    private static boolean isLink(File f) {
        try {
            File parent = f.getParentFile();
            String real = new File(parent.getCanonicalFile(), f.getName()).getCanonicalPath();
            return !real.equals(new File(parent.getCanonicalFile(), f.getName()).getAbsolutePath());
        } catch (IOException e) {
            return true;
        }
    }

    // The launcher writes each file under a temporary name first, then moves it into place, so the
    // game never finds half a save.
    private Bundle move(String from, String to) {
        Bundle out = new Bundle();
        File a = fileOf(from);
        File b = fileOf(to);
        if (a == null || b == null || !from.endsWith(PART) || !a.isFile()) {
            out.putBoolean("ok", false);
            return out;
        }
        out.putBoolean("ok", a.renameTo(b));
        return out;
    }

    // A save the launcher's copy doesn't have, taken away so the game sees exactly the copy.
    private Bundle delete(String path) {
        Bundle out = new Bundle();
        File f = fileOf(path);
        boolean ok = f != null && f.isFile() && f.delete();
        if (ok) {
            pruneEmpty(f.getParentFile(), path);
        }
        out.putBoolean("ok", ok);
        return out;
    }

    // Empty folders the deleted file leaves, up to (not including) the save folder itself.
    private void pruneEmpty(File dir, String path) {
        int depth = path.split("/").length - 2;
        for (int k = 0; k < depth && dir != null; k++) {
            String[] left = dir.list();
            if (left == null || left.length > 0 || !dir.delete()) {
                return;
            }
            dir = dir.getParentFile();
        }
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        mustBeAllowed();
        File f = fileOf(uri.getPathSegments());
        if (f == null) {
            throw new FileNotFoundException("Not a save file.");
        }
        if (mode.equals("r")) {
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        }
        // Writes only ever go to a temporary file (see move).
        if (!f.getName().endsWith(PART)) {
            throw new FileNotFoundException("Write to a temporary file first.");
        }
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) {
            throw new FileNotFoundException("Couldn't make " + dir.getName());
        }
        int write = ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE;
        return ParcelFileDescriptor.open(f, write);
    }

    // ---------- the rest of ContentProvider, unused ----------

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        mustBeAllowed();
        return null;
    }

    @Override
    public String getType(Uri uri) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        mustBeAllowed();
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        mustBeAllowed();
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        mustBeAllowed();
        return 0;
    }

    // ---------- small helpers ----------

    private static byte[] fromHex(String s) {
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static String sha256(byte[] b) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-256").digest(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : d) {
            sb.append(String.format("%02x", x));
        }
        return sb.toString();
    }
}
