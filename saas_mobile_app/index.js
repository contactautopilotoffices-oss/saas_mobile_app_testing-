// App entry (2026-11-21, live ticket alerts): register the lock-screen alert component, Notifee background
// events and the background push task BEFORE expo-router starts the app.
import './lib/perf'; // start-up clock (dev logs only)
import './lib/liveTickets/headless';
import 'expo-router/entry';
