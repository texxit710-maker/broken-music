# DEV-JOURNAL — Broken Music

## v0.8.0 (Android) — 2026-12-15
Статус: нативное Android-приложение (Kotlin + Media3 ExoPlayer) собрано и подписано; GitHub-релиз v0.8.0.

### Что сделано
- `android/` — самостоятельный Gradle-проект (AGP 9.5.3, Gradle 9.9.4, встроенный Kotlin, compileSdk 37,
  minSdk 24, targetSdk 36), пакет `com.brokenmusic.app`, версия 0.8.0 (versionCode 800).
- UI (Aurora Glass, русский, XML + RecyclerView): Главная (hero + чарты SC), Поиск (треки + плейлисты,
  «Показать ещё»), Любимое, Плейлисты (создать/удалить/просмотр), шторка плеера (обложка, seek,
  play/pause, next/prev, shuffle, repeat 0/1/2, ♥, «В плейлист»), мини-плеер, шторка аккаунта
  (вход email/пароль, регистрация — ссылка на сайт, выход), шторка «Добавить в плейлист».
- Звук: Media3 ExoPlayer 1.11.1 (exoplayer + exoplayer-hls + session), `PlaybackService : MediaSessionService`
  — foreground-сервис, уведомление-плеер, экран блокировки; next/prev из MediaSession перехватываются
  в `ForwardingSimpleBasePlayer.handleSeek` → очередь `Playback`.
- Аккаунт: SharedPreferences (`bm`) — токен + кэш библиотеки; синхронизация /api/me и /api/library.
- `StreamResolver`: /api/sc/stream → проверка m3u8 на DRM (SAMPLE-AES / skd:// / cbcs); если с серверных
  IP SoundCloud отдаёт FairPlay-поток — прямой резолв с устройства (client_id из m.soundcloud.com →
  api-v2 tracks → transcodings → незашифрованный HLS).
- Подпись: свой keystore `android/keystore/bm-release.jks` + `android/keystore.properties` (в .gitignore).
- APK: `dist\BrokenMusic-android-v0.8.0.apk` (~6 МБ); GitHub-релиз v0.8.0.

### Проверено
- `gradle assembleRelease` — BUILD SUCCESSFUL; apksigner verify — подпись CN=Broken Music.
- aapt2 dump badging: com.brokenmusic.app 0.8.0 (800), minSdk 24, targetSdk 36, разрешения
  INTERNET/WAKE_LOCK/FOREGROUND_SERVICE(_MEDIA_PLAYBACK)/POST_NOTIFICATIONS, сервис PlaybackService
  (foregroundServiceType=mediaPlayback, intent-filter MediaSessionService).
- Прокси с серверного IP отдаёт cbcs-DRM HLS (init.mp4: enca/tenc/cbcs); прямой резолв с домашней
  сети на 4 треках чарта — незашифрованный HLS (aac_160k или mp3) — ок.

### Проверено на устройстве (RMX3871, Android 16)
- `adb install -r` — ок; запуск; вход в аккаунт (xintoki) — ок; «Популярное сейчас» — 30 треков;
  плейлист SoundCloud SUSPENSE открывается; воспроизведение идёт (MediaSession PLAYING, позиция
  растёт), уведомление-плеер с prev/play-pause/next есть; ♥ синхронизируется («Любимое» = 1);
  мини-плеер на месте; скриншоты главной/поиска/плейлиста — вёрстка без дефектов.

### Доработка после первого теста (в том же релизе v0.8.0)
- Поиск: автодогрузка при прокрутке вниз (порог 8 строк до конца или список не скроллится),
  запросы треков и плейлистов параллельно (быстрее выдача); «Показать ещё» остаётся.
- `StreamResolver`: кэш ссылок 8 мин + фоновая предзагрузка следующего трека очереди
  (переход/автопереход мгновенные).
- Мини-плеер: тонкая полоса прогресса воспроизведения.
- Последний микрофикс (`canScrollVertically` в автодогрузке) в APK-ассете; на телефон
  доустановить при следующем подключении adb (связь с RMX3871 периодически отваливается).

### Доработка 2 (v0.8.0, тот же релиз)
- Плейлист: кнопка «✕» у трека — убрать трек из плейлиста (`Repo.removeFromPlaylist`,
  синхронизируется с аккаунтом).
- «⇄ Перемешать» в «Любимом» и в просмотре плейлиста — перемешанная копия списка в очередь.
- Мини-плеер: кнопка prev (назад).
- Долгое нажатие на трек → меню: «▶ Играть следующим», «＋ В конец очереди», «♥ В избранное /
  убрать», «＋ В плейлист» (`Playback.playNext` / `addToQueue`).
- Сборка и установка на телефон — ок; живой прогон новых кнопок не завершён (пользователь
  в это время пользовался телефоном — YouTube на переднем плане).

### Доработка 3 (v0.8.0) — бесконечная лента Главной
- Сервер: `/api/sc/charts?offset=N` — прокси SoundCloud charts с offset (0/30/60 → разные наборы
  по 30). Задеплоено на Netlify (`netlify deploy --prod --dir public`, аккаунт xintoki).
- Приложение: «Популярное сейчас» догружает следующие 30 треков при прокрутке вниз (тот же
  механизм автодогрузки: порог 8 строк / список не скроллится), дедуп по id, лимит 300 треков,
  «Показать ещё» — индикатор и ручной ретрай; счётчик в заголовке растёт.
- Проверено на устройстве (RMX3871): после свайпов вниз счётчик «Популярное сейчас» 30 → 100
  (загрузились страницы offset=30/60/90).

### Доработка 4 (v0.8.0) — текст песни и баг «Без названия»
- Баг «Без названия» + пустая обложка: в SoundCloud-плейлистах/выдаче бывают заглушки недоступных
  треков (без title/user) — `scTrack` в api.mjs теперь их отфильтровывает. Задеплоено; чарты — 0
  треков без названия/обложки.
- Текст песни: `/api/sc/lyrics?id=` — описание трека SoundCloud (чистка ссылок/хэштегов/промо-строк)
  → lyrics.ovh (точное совпадение → поиск с проверкой пересечения слов). В приложении: кнопка
  «Aa Текст» в шторке плеера (низ: ♥ Нравится / Aa Текст / ＋ Плейлист), пункт «Aa Текст песни» в
  меню долгого нажатия, шторка sheet_lyrics (название, исполнитель, текст, источник); при смене
  трека текст обновляется.
- Проверено live: lyrics 2312226140 → ovh 1437 символов; Miyagi «I Got Love»/«Untouchable» → ovh;
  часть треков — «Текст не найден» (открытые базы покрывают не всё). UI-прогон на устройстве не
  завершён: пользователь параллельно пользовался телефоном.

### Доработка 5 (v0.8.0) — синхронизированный текст, новая иконка, анимации
- `/api/sc/lyrics` теперь сначала LRCLIB (lrclib.net): `synced` (LRC) + `text`, затем описание SC,
  затем lyrics.ovh. Проверено: Wasting Time, GOOSE COAT, Miyagi «I Got Love» — synced есть.
- Приложение: строки LRC — отдельные TextView; текущая строка подсвечивается (белая, жирная,
  стеклянная плашка) и автопрокручивается (по Playback.position каждые 0.5 с); тап по строке —
  переход к этому моменту. Если синхр. текста нет — обычный текст.
- Новая иконка приложения (сгенерирована: тёмный фон, фиолетово-циановое свечение, нота;
  скругление 22%): mipmap mdpi 48 … xxxhdpi 192.
- Анимации/внешний вид: DiffUtil в списке (плавные добавление/удаление/перемещение), шторки —
  слайд снизу + фейд (showSheet/hideSheet), смена вкладок/экранов — слайд-фейд списка (animateListIn),
  сжатие кнопок при нажатии (addPressAnim), мини-плеер выезжает/скрывается, обложки проявляются
  фейдом, логотип «Broken Music» двухцветный.
- UI-прогон синхр. текста на устройстве не завершён (пользователь переключился на YouTube).
- Мульти-поиск «с любой площадки»: бесплатные YouTube-инстансы (Piped/Invidious) проверены —
  почти все недоступны, потоки не отдаются; VK требует вход через VK OAuth. Следующий шаг.

## v0.7.2 — 2026-12-15
Статус: переезд на новый Netlify-аккаунт; сайт + API + мобильная PWA задеплоены.

### Что изменилось
- Новый аккаунт Netlify (b.pavlyuchenko19@mail.ru): сайт **https://broken-music.netlify.app**
  (siteId 165d5241-80c6-4a6e-8f7a-cd3c74d36172, имя broken-music), SSO-защита снята.
- Задеплоено всё: страница аккаунта, /api (аккаунт), /api/sc/* (прокси SoundCloud),
  мобильная PWA /m/ (manifest, sw, иконки, hls.js).
- Приложение: BM_API → https://broken-music.netlify.app/api (main.rs), ссылки в app.js/index.html,
  README; версия 0.7.2.

### Проверено live (broken-music.netlify.app)
- GET /, /m/, /m/app.js, /m/manifest.webmanifest, /m/icon-192.png → 200.
- API аккаунта: register/login/me/save library → ок.
- Прокси SC: charts 30, search 30, playlists 12, playlist (416 треков), stream → hls URL.

## v0.7.1 (mobile PWA) — 2026-12-15
Статус: мобильная версия (PWA) готова в репозитории; деплой на Netlify заблокирован кредитами аккаунта.

### Что сделано
- `site/public/m/` — мобильное веб-приложение (PWA): index.html, style.css, app.js,
  hls.min.js (копия), manifest.webmanifest, sw.js (cache-first для оболочки), иконки
  icon-192/512.png (сгенерированы Node-скриптом без зависимостей).
  Экраны: Главная (hero + чарты SC), Поиск (треки+плейлисты с догрузкой), Любимое,
  Плейлисты (+ создание/просмотр), шторка плеера (обложка, seek, shuffle/repeat, ♥, «В плейлист»),
  мини-плеер над таббаром, лист аккаунта (вход по email/паролю с сайта; регистрация — на сайте),
  Media Session API (управление с экрана блокировки), установка на домашний экран.
- `api.mjs`: добавлен прокси открытого SoundCloud `/api/sc/charts|search|search_playlists|playlist|stream`
  (client_id из m.soundcloud.com, кэш 6ч, fallback-константа; трансходинг hls/progressive).
- На главной сайта — ссылка «Телефонная версия» (/m/).

### Проверено
- node --check app.js/api.mjs OK; локальный сервер + headless Chrome 390x844: скриншот
  мобильной главной — вёрстка аккуратная, дефектов нет.

### Блокер
- Netlify: `POST /sites/.../deploys` → 403 «Account credit usage exceeded — new deploys are
  blocked until credits are added». Free-план credit-free (300 кредитов), период до 23.12.2026.
  Деплой /m/ и прокси /api/sc/* не выполнен; повторить `netlify deploy --prod --dir public`
  в папке site/ после пополнения кредитов/нового периода.

## v0.7.0 — 2026-12-15
Статус: свой аккаунт Broken Music (сайт на Netlify), подключения Яндекс/SoundCloud/VK убраны.

### Что изменилось
- **Сайт**: https://broken-music.netlify.app (Netlify, проект broken-music-player,
  папка `site/`): статическая страница (Aurora Glass, вход/регистрация/профиль) + функция
  `netlify/functions/api.mjs` (Functions v2, path `/api/*`): POST /api/register (email+пароль,
  scrypt, сессии), POST /api/login, POST /api/logout, GET /api/me (user+library),
  POST /api/library (likes/playlists JSON ≤ 400 КБ). Хранилище — Netlify Blobs
  (bm-users, bm-sessions, bm-lib; consistency strong). Сайт был закрыт SSO-защитой аккаунта —
  снято PATCH `sso_login=false`. Деплой: netlify-cli 27.29 (npm -g).
- **Приложение**: из UI убраны входы/аккаунты Яндекс Музыки, SoundCloud, VK (оверлеи не
  показываются; hasYandex()/hasVk() = false; старые токены из config не используются;
  SC-поток — гость). Музыка: открытый SoundCloud (чарты/поиск/стрим без входа) + локальные.
  Аккаунт Broken Music: чип «Войти в аккаунт»/email в топбаре и «Войти/Аккаунт» в сайдбаре →
  модалка «Аккаунт Broken Music» (email/пароль; «Зарегистрироваться на сайте» открывает сайт).
  Rust: api_bm_login/api_bm_logout/api_bm_me/api_bm_save_library (BM_API = сайт/api),
  config +bm_token/bm_email. Лайки (♥) и плейлисты («≡+»: создать/добавить) хранятся в S.bm
  и сохраняются на сервер (saveLibrary, дебаунс 700 мс). «Любимое» и карточки плейлистов —
  из аккаунта. Поиск — SoundCloud (renderScSearch/scSearchMore).

### Проверено live
- API сайта (Node-скрипт): register 200, дубль 409, login 200, неверный пароль 401, me 200,
  save library → me2 (1 лайк, 1 плейлист), logout → me 401. GET / → 200.
- Скриншот v0.7.0: главная, «Войти в аккаунт», меню Главная/Любимое/Поиск/Локальные файлы,
  «Популярное сейчас» 30 треков SC, дефектов нет.
- cargo check/build OK, node --check OK.

### Не проверено вживую
- Вход в аккаунт из приложения и синхронизация лайков/плейлистов (нужен пользователь,
  зарегистрированный на сайте).

## v0.6.0 — 2026-12-15
Статус: универсальный режим (без выбора сервиса) + новый вид Aurora Glass.

### Что изменилось
- **Никакого выбора провайдера**: селект `prov-select` и понятие «активный сервис»
  убраны. При старте `loadEverything()` грузит всё, что подключено: Яндекс (me,
  плейлисты, лайки-ids), SoundCloud (me, лайки, плейлисты, чарты — чарты и без входа),
  VK (me, плейлисты, моя музыка, популярное). S.provider = "all".
- **Главная** — общая: hero «Моя волна» (если есть Яндекс; иначе «Broken Music»),
  «Моя библиотека» — карточки «Мне нравится» (Я), «Мне нравится» (SC), «Моя музыка»
  (VK) + все плейлисты трёх сервисов в одной сетке; «Популярное сейчас» = чарты SC
  + популярное VK, у треков чипы источника (Я / SC / VK).
- **Поиск** — сразу по всем: Яндекс + SoundCloud (треки + плейлисты) + VK,
  объединённый список с чипами; «Показать ещё» догружает SC/VK (searchMoreAll).
- **Любимое** (nav): Яндекс «Мне нравится» + лайки SC + «Моя музыка» VK в одном списке.
- **Аккаунты и сервисы**: чип в топбаре («Яндекс · SoundCloud») и пункт в сайдбаре
  («Настроить») открывают модалку #acc-modal: статус каждого сервиса, Войти/Выйти.
  Старые оверлеи входа открываются оттуда; после входа/выхода — refreshAll().
  Если ничего не подключено — модалка аккаунтов открывается сама.
- Сайдбар: единый список плейлистов всех сервисов с чипами .pl-src.
- mini-плеер: провайдер берётся из текущего трека.
- **Aurora Glass** (новый вид, замена Spotify-палитры): фон #070810 с фиолетово-
  циановыми свечениями, стеклянные панели (rgba+blur+бордер), градиентный акцент
  #7c5cff→#22d3ee, карточки со скруглением 18px и подъёмом при наведении, чипы
  источников, «парящий» плеер-бар (стекло, radius 20), градиентная Play-кнопка,
  тёмное стекло у очереди/модалок/входа.
- Версия 0.6.0. Мёртвые функции старых провайдер-экранов оставлены (не вызываются).

### Проверено
- node --check OK; release build OK.
- Скриншот главной: hero + 2 карточки библиотеки (Я, SC), чип «Яндекс · SoundCloud»,
  «Аккаунты · 2», стиль стекла/градиентов — дефектов нет.

### Не проверено вживую
- Кнопки «Любимое»/поиск по всем на реальных данных после рефакторинга — проверить
  пользователю (логика собрана из прежних рабочих вызовов).

## v0.5.1 — 2026-12-15
Статус: убраны 3 кнопки провайдеров; собрано, опубл.

### Что изменилось
- Удалён блок `#providers` (три кнопки Яндекс/SoundCloud/VK) из сайдбара.
- Переключение источника — компактный `<select id="prov-select" class="prov-select">`
  в топбаре справа (собирается в applyConfig, событие change делегируется на
  #top-login → setProvider). Рядом — логин (`.top-user`). updateProviderUI
  синхронизирует значение селекта.
- CSS: .prov-select (тёмная пилюля #1f1f1f, кастомная стрелка data-URI, hover #2a2a2a).

### Проверено
- node --check OK, release build OK, скриншоты: кнопок нет, селект «SoundCloud» + логин
  справа вверху на месте, дефектов нет.

## v0.5.0 — 2026-12-14
Статус: интерфейс в стиле Spotify, одна версия exe; собрано, опубл.

### Что изменилось
- Редизайн под Spotify (референс: Spotify + открытый Spot+ /spot-plus с GitHub):
  чёрный фон #000, панели #121212, акцент #1db954/#1ed760; сайдбар из двух
  скруглённых карточек (.side-card .side-top/.side-bottom — обёртки в index.html);
  переключатель провайдеров — белая пилюля в тёмном контейнере; навбар с зелёной
  активной иконкой; топбар: круглая кнопка «назад» + овальный поиск #242424
  (focus — белая рамка); hero с зелёным градиентом (sheen убран); карточки #181818
  → #282828 с ▶-кнопкой на обложке при наведении (CSS ::after); заголовки списков/
  артиста 46px, кнопки-пилюли (primary — зелёная с чёрным текстом), плеер-бар #000
  с зелёной круглой Play; очередь/модалка/вход перекрашены; тема провайдеров — зелёная
  для всех (цвет провайдера — только в бейдже).
- Одна версия: из dist удалены BrokenMusic-0.2.3/0.3.0/0.4.0.exe и старые zip —
  остался один `dist\BrokenMusic.exe`; ярлык → `dist\BrokenMusic.exe`; zip для
  релиза собирается отдельно (в dist не хранится).
- Версия 0.5.0 (Cargo.toml/tauri.conf.json). Функциональность 0.4.0 не менялась.

### Проверено
- release build OK; скриншот главной Яндекс (Spotify-стиль) — дефектов нет
  (analyze_image: «визуальных дефектов не обнаружено»).
- dist: BrokenMusic.exe + README.txt (см. листинг), ярлык указывает на новый exe.

## v0.4.0 — 2026-12-14
Статус: VK Музыка, плейлисты, очередь, дискография, похожие, кнопки; собрано, опубликовано на GitHub.

### Что изменилось
- **VK Музыка** (`vk.rs`, провайдер «VK»): `audio.get` (моя музыка, страницы по 100),
  `audio.search` (40), `audio.getPopular`, `audio.getPlaylists`, `audio.getPlaylistById`,
  `audio.get` по плейлисту (пагинация), `audio.getById` → свежий `url` (mp3 или
  `index.m3u8` → hls.js), `audio.add`/`audio.delete` — «♥» = моя музыка (сравнение по
  artist|title), `execute.addAudioToPlaylist` — в плейлист VK. Вход: окно
  `oauth.vk.com/authorize?client_id=2685278&scope=audio,offline&response_type=token`
  → опрос `win.url()` → `parse_redirect` → `users.get`; плюс ручной токен
  (normalize_token понимает URL c access_token). UA Kate Mobile обязателен.
  API v5.131 via api.vk.com/method.
- **Плейлисты**: кнопка «≡+» (row-btn.pl) → модалка `#pl-modal` со списком плейлистов
  провайдера. Яндекс: `POST /users/{uid}/playlists/{kind}/change` (form kind, revision,
  diff insert at 0; 412 → повтор), создание `POST /users/{uid}/playlists/create`
  (title, visibility=public) и сразу добавление; SoundCloud: PUT /playlists/{id}
  (playlist.tracks = все id + новый); VK: execute.addAudioToPlaylist.
- **Очередь**: панель `#queue-panel` (кнопка в плеере); drag&drop (HTML5 DnD,
  индикаторы drop-before/after), удаление, очистка, перемешать; S.qi корректируется.
- **Артист**: direct-albums (все страницы, до 20×50) → полная дискография с
  albums_total; tracks_total из pager + `api_artist_tracks(artist_id, page)` и
  «Показать ещё»/автодогрузка; `artists/{id}/similar` → блок «Похожие исполнители» (24).
- **Кнопки**: shuffle, repeat (0→1→2; все/один), ♥ текущего трека, очередь, «Назад»
  (стек viewSpec + goBack), «Перемешать» в списках (shuffle-play), шаффл/очистка очереди.
  advance(auto)/prevTrack — единая логика next/ended с учётом shuffle/repeat/wave.
- **Исправлено**: `playlist()` Яндекса → `/users/{uid}/playlists/{kind}` (старый путь
  давал 404 — плейлисты не открывались); `likes_ids` → `result.library.tracks`.
- UI: 3-й провайдер, синяя тема VK (body.theme-vk + --grad переопределён), bg-vk,
  hero.vk, vk-mark, пров-badge.vk; mini.html понимает vk.
- config: +vk_token, vk_uid, vk_name (serde default); версии 0.4.0.

### Проверено live (токен из %APPDATA%\BrokenMusic\config.json)
- `cargo test` — 9 unit passed; release build OK.
- `live_artist_extras`: ARTIK & ASTI albums=42/42, tracks=50/109, similar=24; page1=50.
- `live_playlist_create_add_delete`: create kind → change (rev 1→2, tracks 0→1) → dup
  отклонён → delete ok. (тестовые плейлисты удалены, в аккаунте не остались.)
- OAuth VK: GET authorize → 302 на id.vk.com (client 2685278, scope audio offline) —
  страница жива. Anon-токен 6287487 проверен: audio.search/getPopular с анонимом
  запрещены (error 28) — поэтому только пользовательский токен.
- Скриншоты окна: SC-главная, Яндекс-главная, VK-оверлей входа — все элементы на месте,
  дефектов нет.

### Не проверено вживую (нужен аккаунт VK/действия пользователя)
- Вход VK через окно и воспроизведение VK-треков (нет VK-токена в config на момент сборки).
- Добавление в плейлисты SoundCloud (PUT /playlists/{id} — по докам/примерам API v2).
- Drag&drop очереди и модалка плейлиста — код проверен только синтаксисом (node --check).

### Дальше
- Живой тест VK пользователем; при ошибке 28 — подсказка про токен другого приложения.
- По желанию: жанры/рекомендации VK, тексты, эквалайзер.

## v0.3.0 — 2026-12-12
Статус: мини-плеер, тексты, ссылки SC; собрано.

### Что изменилось
- Мини-плеер: отдельное окно Tauri (`mini.html`), frameless + transparent +
  always_on_top + skip_taskbar; drag через `data-tauri-drag-region`; состояние
  через `api_mini_update` (главное окно пушит раз в секунду) и `api_mini_get`;
  кнопки шлют `api_mini_action` → событие `mini-action` в main (toggle/next/prev),
  expand поднимает главное окно, close закрывает мини. Закрытие main закрывает мини.
- Тексты: `GET /tracks/{numeric}/lyrics?timeStamp&sign`, sign = base64(HMAC-SHA256(
  key p93jhgh689SBReK6ghtw62, `{track_id}{ts}`)); downloadUrl → LRC → очистка
  таймкодов. Для аккаунта без Плюса API отдаёт заглушку — UI показывает
  «нужен Плюс». Модалка по кнопке «Aa».
- SoundCloud: `/resolve` по вставленной ссылке (трек/плейлист); Go+ — токен
  передаётся в запрос трека и media; клик «Моя волна» сразу запускает треки.
- capabilities: добавлено окно `mini` и `core:window:allow-start-dragging`.

### Проверено live
- Lyrics HMAC: API 200, для аккаунта sub_only=true (ожидаемо без Плюса).
- SC resolve/search/stream — ранее; компиляция и node --check зелёные.

## v0.2.4 — 2026-12-12
Статус: бесконечные списки и поиск SC; собрано.

### Что изменилось
- Волна (и волна исполнителя) догружается в список при прокрутке и по кнопке
  «Показать ещё»: `wave_more` теперь набирает до ~25 новых треков за вызов
  (5 партий сессии, queue без повторов). Плейлист не режется 30-ю.
- Автодогрузка списка по скроллу (`.content`): общий механизм `autoLoadFn`.
- SoundCloud поиск: пагинация треков (offset по 30) + секция «Плейлисты»
  (12 карточек), автодогрузка треков при прокрутке.
- API: `api_sc_search` принимает offset, добавлен `api_sc_search_playlists`.

### Проверено live
- wave_more = 25 за вызов; SC search: page1=30, page2=30, playlists=12.

## v0.2.3 — 2026-12-12
Статус: страницы артиста/альбома; собрано.

### Что изменилось
- Кликабельные исполнитель и альбом в строках треков.
- Страница исполнителя: `GET /artists/{id}/brief-info` (имя, аватар, альбомы) +
  `GET /artists/{id}/tracks?page=0&page-size=50` (треки). Кнопки «Слушать» и
  «Волна исполнителя».
- Волна исполнителя: радио-сессия с сидом `artist:{id}` — 30 треков, автопродление
  тем же механизмом, что и «Моя волна».
- Страница альбома: `GET /albums/{id}/with-tracks` → volumes → треки.
- В TrackView добавлены `artist_id` и `album_id`.

### Проверено live
- artist: 50 треков, 9 альбомов, аватар; album: треки из volumes;
  artist_wave: 30 треков.

## v0.2.2 — 2026-12-12
Статус: волна починена, лимиты списков убраны; собрано.

### Что изменилось
- «Моя волна» переведена со станции на **радио-сессии** (как в приложении Яндекса):
  `POST /rotor/session/new` (seeds user:onyourwave) → `POST /rotor/session/{id}/tracks`
  с queue уже полученных треков. Старт — 30 треков (6 партий по 5), при окончании
  очереди волна автоматически добирает следующую партию (бесконечно, без повторов).
- Фолбэк на старую станцию, если сессия недоступна.
- SoundCloud: лайки грузятся всеми страницами (`linked_partitioning`, next_href,
  limit=200, до 5000), а не первые 50.

### Проверено
- Живой тест: wave_start → 30 треков, wave_more → +5 новых (сессия сохраняется).
- cargo check/test, node --check.

## v0.2.1 — 2026-12-12
Статус: удобство и внешний вид; собрано.

### Что изменилось
- Громкость: широкий ползунок + проценты, колесо мыши (шаг 1%), стрелки (1%),
  значение сохраняется.
- Темы провайдеров: у Яндекса — фиолетово-розовый фон, у SoundCloud — оранжевый;
  плавный кроссфейд фоновых слоёв и акцентных цветов при переключении.
- Треки: наведение показывает ▶; в строке появились ♥ (лайк/анлайк: Яндекс
  `/users/{uid}/likes/tracks/add-multiple|remove`, SoundCloud `track_likes` PUT/DELETE)
  и «+» (в очередь). Лайкнутые треки подтягиваются при входе.
- README обновлён.

### Проверено
- cargo check/build, node --check; логика лайков — по openapi/docs (живой тест
  требует аккаунта пользователя).

## v0.2.0 — 2026-12-12
Статус: добавлен SoundCloud с входом; собрано.

### Что изменилось
- Провайдеры: переключатель «Яндекс» / «SoundCloud» в сайдбаре; выбор сохраняется
  в config (`provider`).
- `soundcloud.rs`: client_id из `m.soundcloud.com` (regex `"clientId":"<32>"`, fallback
  константа), API v2 (search, charts `kind=trending`, likes, playlists, playlist,
  track, media/transcoding), обложки: i1→i2, `-large`→`-t500x500`.
- Вход SoundCloud: WebView2 на m.soundcloud.com/signin, опрос cookie `oauth_token`
  через `WebviewWindow::cookies()`, проверка через api-auth/connect/session и /me,
  сохранение токена. Есть ручная вставка токена.
- Воспроизведение SoundCloud: HLS (fMP4) через hls.js в WebView (CORS `*`),
  `<audio>` + события; Яндекс/локальные — по-прежнему rodio. Кнопки плеера
  ветвятся по типу трека.
- Фон: анимированные градиентные пятна (bgdrift), блик на hero, блобы на экранах входа.
- Гость SoundCloud: чарты и поиск без входа.

### Проверено
- cargo check/test зелёные (live-тест #[ignore]: search, charts 30, HLS URL).
- Живой API из Rust: поиск, чарты, стрим-ссылка.
- CSS/JS без BOM, node --check OK.

### Осталось проверить вживую
- Вход в SoundCloud (нужен аккаунт) и проигрывание HLS в окне.
- Лайки/плейлисты после входа.

## v0.1.1 — 2026-12-12
Статус: вход переделан, сборка готова.

### Что изменилось
- Вход «в окне Яндекса» (Tauri WebView2) не грузил oauth.yandex.ru (белый экран) —
  заменён на OAuth Device Flow: `POST /device/code` (client_id 23cabbbd…, confirmation
  в браузере) → пользователь вводит код на ya.ru/device → приложение опрашивает
  `/token` с `grant_type=device_code` (нестандартный Yandex-вариант, проверено curl:
  до подтверждения отдаёт `authorization_pending`).
- Кнопка «Зарегистрироваться» — открывает passport.yandex.ru/registration в браузере.
- Парольный вход оставлен основным (endpoint принимает grant_type=password).
- Исправления: защита от двойного переключения треков по `ended`, скрытие «Выйти»
  у гостя.

### Проверено
- `cargo check/test` — OK, release build OK, UI входа и главный экран — скриншоты.
- Device flow: `device/code` выдаёт код, token-poll отвечает `authorization_pending`
  (полное подтверждение требует аккаунта).

## v0.1.0 — 2026-12-12
Статус: MVP собран и запускается.

### Стек и архитектура
- Tauri 2.13 (WebView2) + Rust-ядро; фронтенд — ванильные HTML/CSS/JS (без npm).
- rodio 0.20 (symphonia) для воспроизведения; reqwest для API.
- `src-tauri/src/yandex.rs` — весь неофициальный API Яндекс Музыки:
  account/status, users/{uid}/playlists/list, playlists/{uid}/{kind}, search,
  rotor station user:onyourwave, tracks/{key}/download-info → md5-подпись mp3.
- `player.rs` — отдельный аудиопоток rodio + очередь команд, состояние для UI.
- `config.rs` — `%APPDATA%\BrokenMusic\config.json` (токен, громкость, папка, логин).
- `local.rs` — рекурсивный скан mp3/flac/wav/ogg.
- Вход: password grant oauth.yandex.ru → фолбэк «окно Яндекса» (перехват токена
  из редиректа/init-скрипта) → фолбэк ручной токен. Пароль не хранится.

### Проверено
- `cargo check` — OK; `cargo test` — 2/2 (парсер XML, обложки).
- `cargo build --release` — OK; `dist\BrokenMusic.exe` (≈9 МБ), запускается.
- UI проверен скриншотами: экран входа и главный экран (сайдбар, баннер волны,
  карточки, плеер-бар) отрисованы корректно.

### Не проверено вживую (нужен аккаунт пользователя)
- Реальный вход (password grant / окно Яндекса) и стриминг треков.
- Наличие подписки: API может отдавать preview/ошибку — обработка уже есть в UI.

### Дальше
1. Живой тест входа и воспроизведения; правки по фактическим ответам API.
2. Провайдеры: Spotify (librespot, Premium), SoundCloud (client_id), VK Музыка.
3. Плейлисты: лайки-кнопки, поиск внутри плейлиста, «добавить в очередь».
