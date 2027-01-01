# Build the Android app

The Android app holds the web pages and opens without internet. It uses the same Supabase project as the website and calls the website for `/api` routes, so deploy the website and its migrations first.

You need Android Studio (its Java is enough) and the Android SDK.

## Release key

Every version must be signed with the same key, or phones refuse the update. Make it once, keep it and its password outside this repository, and keep a second copy:

```sh
keytool -genkeypair -keystore acapo.jks -alias acapo -keyalg RSA -keysize 4096 -validity 10000
```

## Make a version

1. Raise `version` in `package.json` (and `package-lock.json`) with `npm version <new version> --no-git-tag-version`.
2. Build:

   ```sh
   export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
   export ANDROID_HOME="$HOME/Library/Android/sdk"
   export NEXT_PUBLIC_API_URL=https://acapo-pos.vercel.app
   export NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
   export NEXT_PUBLIC_SUPABASE_ANON_KEY=your-public-anon-key
   npm run build:app
   export ACAPO_KEYSTORE=/path/to/acapo.jks
   read -rs ACAPO_KEYSTORE_PASSWORD && export ACAPO_KEYSTORE_PASSWORD
   (cd android && ./gradlew assembleRelease)
   ```

3. Publish `android/app/build/outputs/apk/release/app-release.apk` as a GitHub release with the tag `v<version>`. Installed apps compare this tag with their own version and show a download notice.

Only `NEXT_PUBLIC_` values go into the app. Never give this build the service role key or the Paystack key.
