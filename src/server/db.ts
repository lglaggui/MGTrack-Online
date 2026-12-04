import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const dbPath = path.join(dataDir, 'mgtrack.sqlite');
export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    full_name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    email TEXT,
    phone TEXT,
    role TEXT NOT NULL,
    status TEXT NOT NULL,
    avatar_photo TEXT,
    created_at TEXT NOT NULL,
    last_login_at TEXT,
    password_hash TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    last_activity_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS routes (
    id INTEGER PRIMARY KEY,
    route_name TEXT NOT NULL,
    route_description TEXT,
    municipalities TEXT,
    status TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS personnel (
    id INTEGER PRIMARY KEY,
    full_name TEXT NOT NULL,
    personnel_type TEXT NOT NULL,
    phone TEXT,
    status TEXT NOT NULL,
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS trucks (
    id INTEGER PRIMARY KEY,
    plate_number TEXT NOT NULL,
    truck_label TEXT,
    truck_type TEXT NOT NULL,
    default_driver_id INTEGER,
    default_agent_id INTEGER,
    default_route_id INTEGER,
    is_custom INTEGER NOT NULL,
    status TEXT NOT NULL,
    notes TEXT,
    route_color TEXT
  );

  CREATE TABLE IF NOT EXISTS geofences (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    customer_name TEXT,
    address TEXT,
    contact_number TEXT,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    radius_m INTEGER NOT NULL,
    zone_type TEXT NOT NULL,
    notes TEXT,
    is_active INTEGER NOT NULL,
    last_delivered_at TEXT
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY,
    customer_name TEXT NOT NULL,
    province TEXT NOT NULL,
    municipality TEXT NOT NULL,
    barangay TEXT,
    address TEXT,
    contact_number TEXT,
    notes TEXT,
    status TEXT NOT NULL,
    geofence_id INTEGER,
    last_delivered_at TEXT
  );

  CREATE TABLE IF NOT EXISTS phone_codes (
    id INTEGER PRIMARY KEY,
    display_name TEXT NOT NULL,
    truck_plate TEXT NOT NULL,
    unit_label TEXT NOT NULL,
    activation_code TEXT NOT NULL,
    phone_role TEXT NOT NULL,
    assigned_user_id INTEGER,
    assigned_user_name TEXT,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS phone_applications (
    id INTEGER PRIMARY KEY,
    phone_code_id INTEGER NOT NULL,
    display_name TEXT NOT NULL,
    truck_plate TEXT NOT NULL,
    unit_label TEXT NOT NULL,
    device_label TEXT NOT NULL,
    phone_role TEXT,
    assigned_user_id INTEGER,
    assigned_user_name TEXT,
    status TEXT NOT NULL,
    requested_at TEXT NOT NULL,
    reviewed_at TEXT,
    review_note TEXT,
    device_id INTEGER,
    poll_key_hash TEXT NOT NULL,
    device_identifier_hash TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    user_name TEXT NOT NULL,
    role TEXT NOT NULL,
    device_label TEXT NOT NULL,
    platform TEXT NOT NULL,
    status TEXT NOT NULL,
    truck_plate TEXT,
    unit_label TEXT,
    last_seen_at TEXT,
    active_geofence_id INTEGER,
    active_geofence_label TEXT,
    speed_mps REAL,
    accuracy_m REAL,
    heading_deg REAL,
    battery_pct INTEGER,
    battery_charging INTEGER,
    signal_bars INTEGER,
    signal_type TEXT,
    signal_rtt_ms INTEGER,
    is_sharing_live INTEGER NOT NULL,
    tracking_paused_at TEXT
  );

  CREATE TABLE IF NOT EXISTS device_tokens (
    device_id INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL,
    raw_demo_token TEXT
  );

  CREATE TABLE IF NOT EXISTS location_points (
    id INTEGER PRIMARY KEY,
    device_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy_m REAL,
    speed_mps REAL,
    heading_deg REAL,
    recorded_at TEXT NOT NULL,
    source TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_loc_dev_time ON location_points(device_id, recorded_at);

  CREATE TABLE IF NOT EXISTS device_telemetry_history (
    id INTEGER PRIMARY KEY,
    device_id INTEGER NOT NULL,
    truck_plate TEXT,
    battery_pct INTEGER NOT NULL,
    battery_charging INTEGER NOT NULL DEFAULT 0,
    recorded_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tel_dev_time ON device_telemetry_history(device_id, recorded_at);
  CREATE INDEX IF NOT EXISTS idx_tel_plate_time ON device_telemetry_history(truck_plate, recorded_at);

  CREATE TABLE IF NOT EXISTS geofence_events (
    id INTEGER PRIMARY KEY,
    device_id INTEGER NOT NULL,
    device_label TEXT NOT NULL,
    truck_plate TEXT,
    driver_name TEXT NOT NULL,
    geofence_id INTEGER,
    geofence_name TEXT NOT NULL,
    zone_type TEXT NOT NULL,
    event_type TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    distance_m REAL,
    dwell_seconds INTEGER,
    recorded_at TEXT NOT NULL,
    auto_logged_run_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS truck_runs (
    id INTEGER PRIMARY KEY,
    run_date TEXT NOT NULL,
    truck_id INTEGER,
    truck_plate TEXT NOT NULL,
    run_number INTEGER NOT NULL,
    driver_name TEXT,
    agent_name TEXT,
    route_name TEXT,
    convoy_code TEXT,
    departure_time TEXT,
    arrival_time TEXT,
    load_out_full INTEGER NOT NULL DEFAULT 0,
    returned_full INTEGER,
    returned_empty INTEGER,
    status TEXT NOT NULL,
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS truck_run_events (
    id INTEGER PRIMARY KEY,
    run_id INTEGER NOT NULL,
    sort_order INTEGER NOT NULL,
    event_time TEXT NOT NULL,
    event_type TEXT NOT NULL,
    place_name TEXT NOT NULL,
    municipality TEXT,
    details TEXT,
    source TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS daily_deliveries (
    id INTEGER PRIMARY KEY,
    delivery_date TEXT NOT NULL,
    customer_id INTEGER,
    customer_name TEXT NOT NULL,
    municipality TEXT,
    truck_plate TEXT,
    driver_name TEXT,
    agent_name TEXT,
    planned_quantity INTEGER,
    actual_quantity INTEGER,
    empty_collected INTEGER,
    payment_method TEXT,
    pod_note TEXT,
    pod_signature TEXT,
    pod_photo TEXT,
    delivered_at TEXT,
    sort_order INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    remarks TEXT,
    geofence_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS customer_suggestions (
    id INTEGER PRIMARY KEY,
    device_id INTEGER NOT NULL,
    device_label TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    submitted_by TEXT NOT NULL,
    possible_name TEXT,
    notes TEXT,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy_m REAL,
    recorded_at TEXT NOT NULL,
    status TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS share_links (
    token TEXT PRIMARY KEY,
    run_id INTEGER,
    device_id INTEGER NOT NULL,
    truck_plate TEXT NOT NULL,
    driver_name TEXT NOT NULL,
    label TEXT NOT NULL,
    target_geofence_id INTEGER,
    target_geofence_name TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    is_active INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exception_alerts (
    id INTEGER PRIMARY KEY,
    alert_date TEXT NOT NULL,
    device_id INTEGER NOT NULL,
    truck_plate TEXT,
    driver_name TEXT NOT NULL,
    alert_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    title TEXT NOT NULL,
    details TEXT,
    latitude REAL,
    longitude REAL,
    recorded_at TEXT NOT NULL,
    resolved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS dispatch_messages (
    id INTEGER PRIMARY KEY,
    device_id INTEGER NOT NULL,
    truck_plate TEXT,
    driver_name TEXT NOT NULL,
    sender_id INTEGER NOT NULL,
    sender_name TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    category TEXT NOT NULL,
    body TEXT NOT NULL,
    latitude REAL,
    longitude REAL,
    created_at TEXT NOT NULL,
    read_at TEXT
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_admin_audit_time ON admin_audit_logs(created_at);

  CREATE TABLE IF NOT EXISTS maintenance_schedules (
    id INTEGER PRIMARY KEY,
    truck_id INTEGER NOT NULL,
    truck_plate TEXT NOT NULL,
    service_type TEXT NOT NULL,
    interval_km REAL,
    interval_engine_hours REAL,
    warn_before_km REAL DEFAULT 500,
    warn_before_hours REAL DEFAULT 15,
    last_service_odometer_km REAL DEFAULT 0,
    last_service_engine_hours REAL DEFAULT 0,
    last_service_date TEXT,
    notes TEXT,
    is_active INTEGER DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_maint_sched_truck ON maintenance_schedules(truck_id);

  CREATE TABLE IF NOT EXISTS maintenance_logs (
    id INTEGER PRIMARY KEY,
    schedule_id INTEGER,
    truck_id INTEGER NOT NULL,
    truck_plate TEXT NOT NULL,
    service_type TEXT NOT NULL,
    odometer_km REAL NOT NULL,
    engine_hours REAL NOT NULL,
    serviced_at TEXT NOT NULL,
    performed_by TEXT,
    cost_php REAL,
    notes TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_maint_log_truck ON maintenance_logs(truck_id);

  CREATE TABLE IF NOT EXISTS phone_directory_entries (
    id INTEGER PRIMARY KEY,
    device_id INTEGER,
    phone_label TEXT NOT NULL,
    handler_name TEXT NOT NULL,
    phone_number TEXT NOT NULL DEFAULT '',
    gmail_address TEXT NOT NULL DEFAULT '',
    app_login_username TEXT NOT NULL DEFAULT '',
    app_password_enc TEXT NOT NULL DEFAULT '',
    truck_plate TEXT,
    notes TEXT NOT NULL DEFAULT '',
    custom_fields_json TEXT NOT NULL DEFAULT '{}',
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS daily_phone_assignments (
    id INTEGER PRIMARY KEY,
    assignment_date TEXT NOT NULL,
    device_id INTEGER NOT NULL,
    phone_label TEXT NOT NULL,
    crew_user_id INTEGER,
    crew_personnel_id INTEGER,
    crew_name TEXT NOT NULL,
    crew_role TEXT NOT NULL DEFAULT 'driver_agent',
    truck_plate TEXT,
    notes TEXT NOT NULL DEFAULT '',
    assigned_by TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE(assignment_date, device_id)
  );
  CREATE INDEX IF NOT EXISTS idx_daily_pairing_date ON daily_phone_assignments(assignment_date);
`);

const userTableCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
if (!userTableCols.some((c) => c.name === 'avatar_photo')) {
  db.exec('ALTER TABLE users ADD COLUMN avatar_photo TEXT');
}
if (!userTableCols.some((c) => c.name === 'admin_kind')) {
  db.exec('ALTER TABLE users ADD COLUMN admin_kind TEXT');
}
if (!userTableCols.some((c) => c.name === 'permissions_json')) {
  db.exec('ALTER TABLE users ADD COLUMN permissions_json TEXT');
}

const phoneCodeCols = db.prepare('PRAGMA table_info(phone_codes)').all() as Array<{ name: string }>;
if (!phoneCodeCols.some((c) => c.name === 'assigned_user_id')) {
  db.exec('ALTER TABLE phone_codes ADD COLUMN assigned_user_id INTEGER');
}
if (!phoneCodeCols.some((c) => c.name === 'assigned_user_name')) {
  db.exec('ALTER TABLE phone_codes ADD COLUMN assigned_user_name TEXT');
}

const phoneAppCols = db.prepare('PRAGMA table_info(phone_applications)').all() as Array<{ name: string }>;
if (!phoneAppCols.some((c) => c.name === 'assigned_user_id')) {
  db.exec('ALTER TABLE phone_applications ADD COLUMN assigned_user_id INTEGER');
}
if (!phoneAppCols.some((c) => c.name === 'assigned_user_name')) {
  db.exec('ALTER TABLE phone_applications ADD COLUMN assigned_user_name TEXT');
}
if (!phoneAppCols.some((c) => c.name === 'phone_role')) {
  db.exec('ALTER TABLE phone_applications ADD COLUMN phone_role TEXT');
}

const truckCols = db.prepare('PRAGMA table_info(trucks)').all() as Array<{ name: string }>;
if (!truckCols.some((c) => c.name === 'route_color')) {
  db.exec('ALTER TABLE trucks ADD COLUMN route_color TEXT');
}
if (!truckCols.some((c) => c.name === 'baseline_odometer_km')) {
  db.exec('ALTER TABLE trucks ADD COLUMN baseline_odometer_km REAL DEFAULT 0');
}
if (!truckCols.some((c) => c.name === 'baseline_engine_hours')) {
  db.exec('ALTER TABLE trucks ADD COLUMN baseline_engine_hours REAL DEFAULT 0');
}

const deviceCols = db.prepare('PRAGMA table_info(devices)').all() as Array<{ name: string }>;
if (!deviceCols.some((c) => c.name === 'battery_charging')) {
  db.exec('ALTER TABLE devices ADD COLUMN battery_charging INTEGER');
}
if (!deviceCols.some((c) => c.name === 'signal_bars')) {
  db.exec('ALTER TABLE devices ADD COLUMN signal_bars INTEGER');
}
if (!deviceCols.some((c) => c.name === 'signal_type')) {
  db.exec('ALTER TABLE devices ADD COLUMN signal_type TEXT');
}
if (!deviceCols.some((c) => c.name === 'signal_rtt_ms')) {
  db.exec('ALTER TABLE devices ADD COLUMN signal_rtt_ms INTEGER');
}
if (!deviceCols.some((c) => c.name === 'motion_state')) {
  db.exec('ALTER TABLE devices ADD COLUMN motion_state TEXT');
}
if (!deviceCols.some((c) => c.name === 'walk_distance_m')) {
  db.exec('ALTER TABLE devices ADD COLUMN walk_distance_m INTEGER');
}
if (!deviceCols.some((c) => c.name === 'anchor_latitude')) {
  db.exec('ALTER TABLE devices ADD COLUMN anchor_latitude REAL');
}
if (!deviceCols.some((c) => c.name === 'anchor_longitude')) {
  db.exec('ALTER TABLE devices ADD COLUMN anchor_longitude REAL');
}
if (!deviceCols.some((c) => c.name === 'jitter_suppressed_count')) {
  db.exec('ALTER TABLE devices ADD COLUMN jitter_suppressed_count INTEGER');
}
if (!deviceCols.some((c) => c.name === 'last_filter_reason')) {
  db.exec('ALTER TABLE devices ADD COLUMN last_filter_reason TEXT');
}

const locPtCols = db.prepare('PRAGMA table_info(location_points)').all() as Array<{ name: string }>;
if (!locPtCols.some((c) => c.name === 'motion_state')) {
  db.exec('ALTER TABLE location_points ADD COLUMN motion_state TEXT');
}
if (!locPtCols.some((c) => c.name === 'walk_distance_m')) {
  db.exec('ALTER TABLE location_points ADD COLUMN walk_distance_m INTEGER');
}


export function withTransaction(fn: () => void): void {
  db.exec('BEGIN');
  try {
    fn();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
