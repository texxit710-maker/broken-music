use rodio::{Decoder, OutputStream, Sink, Source};
use serde::Serialize;
use std::io::Cursor;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Default)]
pub struct PlayerState {
    pub playing: bool,
    pub loading: bool,
    pub position: f64,
    pub duration: f64,
    pub volume: f32,
    pub ended: bool,
    pub error: Option<String>,
}

pub enum Cmd {
    Play(Vec<u8>),
    Pause,
    Resume,
    Seek(f64),
    Volume(f32),
    Stop,
}

pub struct Player {
    tx: Mutex<Sender<Cmd>>,
    state: Arc<Mutex<PlayerState>>,
}

impl Player {
    pub fn new(volume: f32) -> Self {
        let (tx, rx) = channel();
        let state = Arc::new(Mutex::new(PlayerState {
            volume,
            ..Default::default()
        }));
        let st = state.clone();
        std::thread::spawn(move || run(rx, st));
        Self {
            tx: Mutex::new(tx),
            state,
        }
    }

    fn send(&self, cmd: Cmd) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(cmd);
        }
    }

    pub fn play(&self, bytes: Vec<u8>) {
        self.send(Cmd::Play(bytes));
    }
    pub fn pause(&self) {
        self.send(Cmd::Pause);
    }
    pub fn resume(&self) {
        self.send(Cmd::Resume);
    }
    pub fn seek(&self, sec: f64) {
        self.send(Cmd::Seek(sec));
    }
    pub fn set_volume(&self, v: f32) {
        self.send(Cmd::Volume(v.clamp(0.0, 1.0)));
    }
    pub fn stop(&self) {
        self.send(Cmd::Stop);
    }

    pub fn set_loading(&self) {
        if let Ok(mut st) = self.state.lock() {
            st.loading = true;
            st.error = None;
        }
    }

    pub fn fail(&self, msg: &str) {
        if let Ok(mut st) = self.state.lock() {
            st.loading = false;
            st.error = Some(msg.to_string());
        }
    }

    pub fn snapshot(&self) -> PlayerState {
        self.state
            .lock()
            .map(|st| st.clone())
            .unwrap_or_default()
    }
}

fn run(rx: Receiver<Cmd>, state: Arc<Mutex<PlayerState>>) {
    let (stream, handle) = match OutputStream::try_default() {
        Ok(v) => v,
        Err(e) => {
            if let Ok(mut st) = state.lock() {
                st.error = Some(format!("Аудиоустройство недоступно: {e}"));
            }
            return;
        }
    };
    let _stream = stream;

    let mut sink: Option<Sink> = None;
    let mut started = Instant::now();
    let mut base: f64 = 0.0;
    let mut paused_pos: f64 = 0.0;

    loop {
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(cmd) => match cmd {
                Cmd::Play(bytes) => {
                    drop(sink.take());
                    let cursor = Cursor::new(bytes);
                    match Decoder::new(cursor) {
                        Ok(dec) => {
                            let dur = dec.total_duration().map(|d| d.as_secs_f64()).unwrap_or(0.0);
                            match Sink::try_new(&handle) {
                                Ok(s) => {
                                    if let Ok(mut st) = state.lock() {
                                        s.set_volume(st.volume);
                                        st.loading = false;
                                        st.playing = true;
                                        st.position = 0.0;
                                        st.duration = dur;
                                        st.ended = false;
                                        st.error = None;
                                    }
                                    s.append(dec);
                                    s.play();
                                    sink = Some(s);
                                    started = Instant::now();
                                    base = 0.0;
                                    paused_pos = 0.0;
                                }
                                Err(e) => {
                                    if let Ok(mut st) = state.lock() {
                                        st.loading = false;
                                        st.error = Some(format!("Аудиовыход: {e}"));
                                    }
                                }
                            }
                        }
                        Err(e) => {
                            if let Ok(mut st) = state.lock() {
                                st.loading = false;
                                st.error = Some(format!("Не удалось декодировать аудио: {e}"));
                            }
                        }
                    }
                }
                Cmd::Pause => {
                    if let Some(s) = &sink {
                        s.pause();
                    }
                    if let Ok(mut st) = state.lock() {
                        st.playing = false;
                        let pos = base + started.elapsed().as_secs_f64();
                        paused_pos = if st.duration > 0.0 {
                            pos.min(st.duration)
                        } else {
                            pos
                        };
                        st.position = paused_pos;
                    }
                }
                Cmd::Resume => {
                    if let Some(s) = &sink {
                        s.play();
                    }
                    if let Ok(mut st) = state.lock() {
                        st.playing = true;
                        st.ended = false;
                    }
                    base = paused_pos;
                    started = Instant::now();
                }
                Cmd::Seek(sec) => {
                    let target = sec.max(0.0);
                    if let Some(s) = &sink {
                        let _ = s.try_seek(Duration::from_secs_f64(target));
                    }
                    base = target;
                    paused_pos = target;
                    started = Instant::now();
                    if let Ok(mut st) = state.lock() {
                        st.position = target;
                        st.ended = false;
                    }
                }
                Cmd::Volume(v) => {
                    if let Some(s) = &sink {
                        s.set_volume(v);
                    }
                    if let Ok(mut st) = state.lock() {
                        st.volume = v;
                    }
                }
                Cmd::Stop => {
                    drop(sink.take());
                    if let Ok(mut st) = state.lock() {
                        st.playing = false;
                        st.position = 0.0;
                        st.duration = 0.0;
                    }
                }
            },
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }

        if let Some(s) = &sink {
            if let Ok(mut st) = state.lock() {
                let pos = if st.playing {
                    base + started.elapsed().as_secs_f64()
                } else {
                    paused_pos
                };
                st.position = if st.duration > 0.0 {
                    pos.min(st.duration)
                } else {
                    pos
                };
                if st.playing && s.empty() {
                    st.playing = false;
                    st.ended = true;
                    st.position = st.duration;
                    paused_pos = st.duration;
                }
            }
        }
    }
}
