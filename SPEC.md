# SPEC.md — Broken Music

## 1. Цель и ценность
- Одна главная задача: десктопный плеер для Windows, который играет музыку из
  аккаунтов Яндекс Музыки и SoundCloud и локальных файлов в одном тёмном интерфейсе.
- Кто пользователь: один пользователь (владелец ПК), слушает Яндекс Музыку и SoundCloud.
- Критерий приёмки (MVP v0.1):
  1. Запускается `BrokenMusic.exe` → окно с тёмным UI.
  2. Пользователь входит по почте/логину и паролю (или по коду устройства с
     подтверждением в браузере) → в сайдбаре появляются «Моя волна», «Мне нравится»
     и «Мои плейлисты» с данными аккаунта.
  3. Поиск «Кино» → список треков → клик → играет звук; пауза, перемотка,
     следующий/предыдущий трек, громкость работают.
  4. После перезапуска токен и громкость сохранены.
  5. Можно добавить локальную папку → mp3/flac видны в списке и играют.
  6. (v0.2) Переключатель «Яндекс» / «SoundCloud». В SoundCloud: гость видит чарты и
     поиск; после входа — лайки и плейлисты; трек играет (HLS), лайки/плейлисты
     подтягиваются из аккаунта.
- НЕ входит: Spotify, VK Музыка, скачивание треков, оффлайн-режим, эквалайзер,
  несколько аккаунтов одного сервиса.
  Роадмап после v0.2: Spotify (librespot, Premium) → VK Музыка.

## 2. Стек
- Язык: Rust 1.100 (MSVC), сборка `cargo`.
- Оболочка: Tauri 2 (WebView2 уже есть на машине, rust-browser на wry/tao работает).
- UI: ванильные HTML/CSS/JS (без npm и сборщиков), тёмная тема.
- Аудио: rodio (symphonia-декодер) для Яндекса и локальных файлов; SoundCloud —
  HLS через hls.js + `<audio>` в WebView.
- HTTP: reqwest (rustls) + serde_json.
- Хранилище: `%APPDATA%\BrokenMusic\config.json` (токены, громкость, последняя папка,
  провайдер). Токены — секреты: только этот файл, никогда в репозиторий.
- Хранилище: `%APPDATA%\BrokenMusic\config.json` (токен, громкость, последняя папка).
  Токен — секрет: только этот файл, никогда в репозиторий.

## 3. Команды
- Dev-запуск: `cd src-tauri; cargo run`
- Сборка: `cd src-tauri; cargo build --release`
- Тесты: `cd src-tauri; cargo test` (парсеры ответов API)
- Готовый exe: `dist\BrokenMusic.exe`

## 4. Структура проекта
broken-music/
  SPEC.md
  DEV-JOURNAL.md
  src/                 — фронтенд: index.html, style.css, app.js
  src-tauri/
    Cargo.toml
    tauri.conf.json
    src/main.rs        — инициализация Tauri, команды
    src/yandex.rs      — API Яндекс Музыки (статус, плейлисты, поиск, волна, стрим-URL)
    src/soundcloud.rs  — API SoundCloud (client_id, поиск, чарты, лайки, плейлисты, HLS)
    src/vk.rs          — API VK Музыки (моя музыка, поиск, плейлисты, поток; OAuth-редирект)
    src/player.rs      — воспроизведение (rodio), очередь, seek, громкость
    src/local.rs       — скан локальных mp3/flac
    src/config.rs      — сохранение токенов/настроек
  src/vendor/hls.min.js — hls.js для HLS-воспроизведения SoundCloud
  dist/                — готовый exe

## 5. Границы
- ✅ Всегда: проверять сборку после каждого среза; держать секреты вне кода; API
  Яндекс Музыки — неофициальный, все вызовы изолированы в yandex.rs.
- ⚠️ Спросить: новая зависимость; изменение схемы config.json; удаление данных.
- 🚫 Никогда: токен в коде/логи/коммиты; правки target/; удаление падающего теста.

## 6. Данные и модель
- `Config { token, volume, last_folder }` — JSON в APPDATA.
- Внешний API: `https://api.music.yandex.net` — неофициальный, по OAuth-токену
  пользователя (заголовок `Authorization: OAuth <token>`).
- Вход (по порядку):
  1. Поля логин/пароль в приложении → OAuth password grant на oauth.yandex.ru
     (client_id публичного клиента Яндекс Музыки). Пароль не сохраняется.
  2. Фолбэк: OAuth Device Flow — приложение показывает код, пользователь вводит его
     на ya.ru/device в обычном браузере (капча/2FA работают), приложение опрашивает
     `/token` с `grant_type=device_code` и получает токен.
  3. Фолбэк: ручная вставка токена.
- Поток трека: `/tracks/{id}:{albumId}/download-info` → downloadInfoUrl (XML:
  host, path, ts, s) → ссылка `https://{host}/get-mp3/md5(SALT+path[1:]+s)/{ts}{path}`
  (алгоритм подтверждён по yandex-music-api).
- SoundCloud (неофициальный API v2): client_id из `m.soundcloud.com`
  (`"clientId":"<32>"`), запросы `api-v2.soundcloud.com` с `client_id`;
  вход — WebView `m.soundcloud.com/signin`, cookie `oauth_token` → заголовок
  `Authorization: OAuth <token>`; стрим — HLS fMP4 (`media.transcodings` →
  signed m3u8), играется hls.js. Обложки: `i1`→`i2`, `-large`→`-t500x500`.
- Сущности: Track {id, title, artists[], album, duration, cover}, Playlist {kind,
  title, owner, count, cover}.

## 7. Android-приложение (v0.8.0)
- Папка `android/`: Kotlin + Media3 ExoPlayer (HLS), AGP 9.5.3 / Gradle 9.9.4 (встроенный Kotlin),
  compileSdk 37, minSdk 24, targetSdk 36, пакет `com.brokenmusic.app`.
- Экраны: Главная (чарты), Поиск (треки+плейлисты, догрузка), Любимое, Плейлисты
  (создать/удалить/просмотр), шторка плеера, мини-плеер, аккаунт (вход/выход; регистрация — сайт).
- Звук: `PlaybackService : MediaSessionService` (уведомление-плеер, экран блокировки, фон),
  очередь в `Playback` (shuffle / repeat 0-1-2), next/prev из MediaSession перехватываются
  через `ForwardingSimpleBasePlayer`.
- Поток: `StreamResolver` — /api/sc/stream, проверка m3u8 на DRM (FairPlay cbcs) и фолбэк на
  прямой резолв SoundCloud с устройства; кэш ссылок 8 мин + предзагрузка следующего трека.
- Лента «Популярное сейчас» бесконечная: `/api/sc/charts?offset=N` (прокси SoundCloud charts),
  автодогрузка при скролле; поиск — автодогрузка (порог 8 строк / список не скроллится).
- Плейлисты: создать, удалить, убрать трек («✕»), «⇄ Перемешать»; долгое нажатие на трек — меню
  (играть следующим, в конец очереди, ♥, в плейлист, текст песни).
- Текст песни: `/api/sc/lyrics?id=&dur=` — LRCLIB (synced LRC + plain) → описание SoundCloud →
  lyrics.ovh; шторка «Aa Текст»: синхронные строки с подсветкой текущей и автопрокруткой, тап по
  строке — seek. Прокси scTrack отфильтровывает заглушки недоступных треков.
- Оформление: Aurora Glass, иконка (mipmap mdpi..xxxhdpi), анимации (DiffUtil-список, шторки
  слайд+фейд, смена вкладок, press-scale кнопок, выезд мини-плеера, фейд обложек).
- Аккаунт: SharedPreferences (`bm`) — токен + кэш библиотеки; синхронизация /api/me, /api/library.
- Сборка: `cd android; gradle assembleRelease` (JAVA_HOME = JDK 17+, ANDROID_HOME = C:\Android\Sdk);
  подпись — `android/keystore.properties` + `android/keystore/bm-release.jks` (вне git).
- APK: `dist\BrokenMusic-android-v0.8.0.apk`.

## Чек-лист задач (MVP, тонким срезом)
1. [x] Каркас Tauri: окно «Broken Music», тёмный скелет UI (сайдбар, контент, плеер-бар).
2. [x] yandex.rs: сохранение токена, /account/status, «Мне нравится» + «Мои плейлисты» в сайдбаре.
3. [x] player.rs: download-info → mp3 URL → воспроизведение; play/pause/seek/volume/next.
4. [x] Экран плейлиста + очередь; поиск треков.
5. [x] «Моя волна» (rotor): GET /rotor/station/user:onyourwave/tracks (сверено с openapi).
6. [x] Локальные файлы: добавить папку, скан, воспроизведение.
7. [x] Полировка: обложки, восстановление состояния, сборка `dist\BrokenMusic.exe`.
   Осталось проверить вживую: вход реальным аккаунтом и стриминг (нужен пользователь).
8. [x] SoundCloud: client_id, поиск, чарты, HLS-стрим (живой тест из Rust).
9. [x] SoundCloud: вход через окно (cookie oauth_token), лайки, плейлисты, гость.
10. [x] Провайдер-переключатель, анимированный фон, сборка v0.2.0.
11. [x] v0.2.1: точная громкость (%, колесо, стрелки), темы фона по провайдеру,
    лайки/дизлайки (Яндекс и SoundCloud), добавление в очередь, hover-▶.
12. [x] v0.2.2: «Моя волна» на радио-сессиях (30 треков + бесконечное продление);
    лайки SoundCloud без лимита 50 (все страницы).
13. [x] v0.2.3: страница артиста (треки, альбомы, волна исполнителя) и страница
    альбома; кликабельные имена артистов/альбомов в списках.
14. [x] v0.2.4: догрузка волны/поиска при прокрутке (Показать ещё); поиск SoundCloud
    с плейлистами и пагинацией.
15. [x] v0.3.0: мини-плеер (плавающее окно), тексты песен (Яндекс), вставка ссылок
    SoundCloud, Go+-токен в потоке, автозапуск волны по клику.
16. [x] v0.4.0: VK Музыка: провайдер, вход через окно VK/токен, «Моя музыка»,
    плейлисты, поиск, популярное, прямое воспроизведение без рекламы, ♥=audio.add/delete.
17. [x] v0.4.0: добавление треков в плейлисты (Яндекс: change+diff, создание плейлиста;
    SoundCloud: PUT /playlists/{id}; VK: execute.addAudioToPlaylist), модальное окно выбора.
18. [x] v0.4.0: панель очереди с drag&drop, удаление, «Перемешать», «Очистить».
19. [x] v0.4.0: страница артиста: полная дискография (direct-albums), догрузка треков
    (artist_tracks по страницам), похожие исполнители (artists/{id}/similar).
20. [x] v0.4.0: кнопки: shuffle, repeat (все/один), лайк текущего трека, очередь,
    «назад» (история переходов), «Перемешать» в списках.
21. [x] v0.4.0: исправлено: плейлисты Яндекса (/users/{uid}/playlists/{kind}),
    likes_ids (result.library.tracks).
22. [x] v0.4.0: тема VK (синий акцент/фон), публикация на GitHub.
23. [x] v0.5.0: интерфейс в стиле Spotify (тёмный #000/#121212, зелёный #1db954,
    сайдбар-панели, овальный поиск, карточки с ▶, зелёная Play); одна версия в dist —
    BrokenMusic.exe (старые удалены).
24. [x] v0.5.1: три кнопки провайдеров убраны из сайдбара; выбор источника —
    компактный селект в топбаре справа.
25. [x] v0.6.0: универсальный режим — выбор сервиса убран совсем: главная, поиск,
    «Любимое» и сайдбар объединяют Яндекс + SoundCloud + VK; модалка «Аккаунты»
    (Войти/Выйти по сервисам); новый вид Aurora Glass (стекло + градиенты
    #7c5cff→#22d3ee).
26b. [x] v0.7.1: мобильная PWA (site/public/m/, прокси /api/sc/* в api.mjs) — развёрнута в v0.7.2.
26. [x] v0.7.0: подключения Яндекс/SoundCloud/VK убраны; свой аккаунт Broken Music —
    сайт https://broken-music.netlify.app (папка site/: Netlify Functions +
    Blobs: register/login/logout/me/library), регистрация только на сайте; в приложении
    вход по email/паролю (модалка «Аккаунт Broken Music»); лайки и плейлисты в аккаунте;
    музыка — открытый SoundCloud (гость) + локальные файлы.

27. [x] v0.8.0: нативное Android-приложение (Kotlin + Media3 ExoPlayer): экраны, плеер, MediaSession
    (уведомление/локскрин), аккаунт и синхронизация, обход DRM-потока; APK собран, подписан;
    GitHub-релиз v0.8.0.

## Журнал решений
- 2026-12-15 — Android: нативный Kotlin + Media3 вместо WebView-обёртки; очередь ведёт `Playback`
  (URL потока добывается на трек), next/prev из MediaSession перехватываются через
  `ForwardingSimpleBasePlayer.handleSeek`; прокси с серверных IP SoundCloud отдаёт FairPlay-DRM HLS
  (/cbcs/, SAMPLE-AES) → `StreamResolver` проверяет m3u8 и резолвит напрямую с устройства.
- 2026-12-12 — MVP только Яндекс Музыка; Spotify/SoundCloud/VK — после, через провайдеры.
- 2026-12-12 — Tauri 2 вместо нативного GUI: быстрый UI, Rust-ядро, профиль пользователя.
- 2026-12-14 — VK Музыка — не отдельный сайт/веб-вью, а такой же провайдер-библиотека,
  как SoundCloud: API v5.131, OAuth implicit flow (client 2685278, scope audio,offline),
  UA Kate Mobile, поток по url из audio.getById (mp3 или m3u8 → hls.js).
  ВАЖНО: метод аудио требует токен приложения с доступом к аудио; при ошибке 28 — токен вручную.
- 2026-12-14 — плейлисты Яндекса: чтение через /users/{uid}/playlists/{kind} (старый путь
  /playlists/{uid}/{kind} отдаёт 404); изменение через POST .../change с form-полями
  kind, revision, diff=[{"op":"insert","at":0,"tracks":[{"id":..,"albumId":..}]}] (412 — повтор).
- 2026-12-14 — config.json расширен полями vk_token, vk_uid, vk_name (serde default —
  обратная совместимость).
