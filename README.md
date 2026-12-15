# Broken Music

Десктопный музыкальный плеер для Windows: музыка из открытого SoundCloud, локальные файлы и свой аккаунт Broken Music (лайки, плейлисты, синхронизация).

- Сайт аккаунта (регистрация только там): https://broken-music.netlify.app
- В приложении — только «Войти в аккаунт» с тем же email и паролем; без аккаунта плеер тоже работает.

Rust (Tauri 2 + rodio + hls.js) + ванильные HTML/CSS/JS, без npm и сборщиков. Сайт (`site/`) — Netlify Functions + Netlify Blobs.

## Возможности

### Яндекс Музыка
- Вход по логину/паролю, по коду устройства (ya.ru/device) или вручную токеном.
- «Моя волна» на радио-сессиях: ~30 треков на старт, догрузка при прокрутке, бесконечное продление.
- «Мне нравится», плейлисты, поиск.
- Страница исполнителя: полная дискография (все альбомы, постранично), треки с догрузкой, похожие исполнители, «Волна исполнителя».
- Страница альбома, тексты песен (нужен Плюс).
- Лайки/дизлайки, добавление трека в свои плейлисты, создание нового плейлиста.

### SoundCloud
- Вход в окне приложения (m.soundcloud.com) или токеном; гость-режим.
- Чарты, поиск (треки + плейлисты, пагинация), лайки, плейлисты.
- HLS-воспроизведение (hls.js), вставка ссылок (resolve), Go+.
- Лайки и добавление треков в плейлисты.

### VK Музыка
- Вход через окно VK (OAuth) или вставкой токена.
- «Моя музыка», плейлисты, поиск, популярное.
- Прямое воспроизведение по ссылкам VK (mp3/HLS) — **без рекламных вставок**.
- ♥ — добавить/убрать из «Моей музыки», добавление треков в плейлисты VK.

### Плеер и интерфейс
- Интерфейс в стиле Spotify (за основу — Spotify и открытый Spot+ с GitHub): тёмные панели #121212, зелёный акцент #1db954, сайдбар из двух карточек, овальный поиск, карточки с кнопкой ▶ при наведении, зелёная круглая Play.
- Мини-плеер поверх всех окон, точная громкость (%, колесо, стрелки), очередь с перетаскиванием (drag&drop), перемешивание, повтор (все / один трек), лайк текущего трека, кнопка «назад».
- Локальные файлы: папка или перетаскивание в окно (mp3, flac, wav, ogg).
- Один исполняемый файл `BrokenMusic.exe` со всеми библиотеками.

## Запуск

Готовый exe — в разделе Releases (архив `BrokenMusic-win64-vX.Y.Z.zip`). Распакуйте и запустите `BrokenMusic.exe` (Windows 10/11, WebView2).

## Сборка

```powershell
cd src-tauri
cargo run                # dev-запуск
cargo test               # unit-тесты парсеров
cargo build --release    # exe в target\release\broken-music.exe
```

## Android

Нативное приложение (Kotlin + Media3 ExoPlayer, minSdk 24): APK `BrokenMusic-android-vX.Y.Z.apk` — в разделе Releases. Экраны: Главная (чарты SoundCloud), Поиск, Любимое, Плейлисты, плеер, мини-плеер; вход в аккаунт Broken Music (регистрация — на сайте https://broken-music.netlify.app); фоновое воспроизведение с уведомлением-плеером и управлением с экрана блокировки.

Сборка (нужны JDK 17+ и Android SDK: platform 37, build-tools 36.0.0, `ANDROID_HOME`):

```powershell
cd android
gradle assembleRelease     # APK: app\build\outputs\apk\release\app-release.apk
```

Подпись — из `android/keystore.properties` (в .gitignore). Код: `android/app/src/main/java/com/brokenmusic/app/` — MainActivity.kt (UI), MainAdapter.kt, Playback.kt (очередь), PlaybackService.kt (MediaSessionService + ExoPlayer), StreamResolver.kt (поток: /api/sc/stream + прямой резолв SoundCloud), Api.kt, Repo.kt, Models.kt, CoverLoader.kt.

## Структура

```
android/             Android-приложение (Kotlin + Media3), отдельный Gradle-проект
src/                 фронтенд: index.html, style.css, app.js, mini.html, vendor/hls.min.js
src-tauri/
  src/main.rs        команды Tauri, окно входа VK/SoundCloud
  src/yandex.rs      API Яндекс Музыки (волна, артисты, плейлисты, тексты)
  src/soundcloud.rs  API SoundCloud (поиск, чарты, лайки, плейлисты, HLS)
  src/vk.rs          API VK Музыки (моя музыка, поиск, плейлисты, поток)
  src/player.rs      воспроизведение (rodio), очередь команд
  src/local.rs       скан локальных файлов
  src/config.rs      %APPDATA%\BrokenMusic\config.json
```

## Ограничения

- API Яндекс Музыки, SoundCloud и VK — неофициальные: возможны изменения на стороне сервисов.
- Токены хранятся только в `%APPDATA%\BrokenMusic\config.json`, в репозиторий не попадают.
- SoundCloud Go+/geo-треки и часть треков VK могут не играть — приложение сообщает об ошибке.
