# JK Performance phone app (Expo)

One app for iPhone and Android, in Expo SDK 58. It uses the API in `../server` (see `../docs/API.md`).

- Expo changes every release. Check the SDK 58 docs (`npx @expo/agent-cli docs:search <query>`) before using an Expo or React Native API.
- Add packages with `npx expo install <package>`.
- `ios/` and `android/` are generated. Never edit or commit them: change `app.config.ts`, `plugins/` or `modules/`.
- No Expo account and no EAS. Updates are signed here and served by our own server: `../docs/app-updates.md`.
- Before finishing: `npm run typecheck`, `npm test`, `npm run check:native`.
- If `check:native` fails, the change needs a store build: raise `runtimeVersion` in `app.config.ts`, then run it with `-- --save`.

## Traps already hit

- Sign-in routing uses guards only. A `<Redirect>`, or `useFocusEffect` on a screen a guard opens, leaves a blank or endlessly loading screen on Android. Use `useInView`.
- Save to disk first, then send. Only queue writes that are safe to send twice; a payment is not.
- For a browser preview use `npm run preview:build`. A plain web export talks to the live server.
