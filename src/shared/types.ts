import type { PermissionKey, UserPermissions } from './permissions';

export type { PermissionKey, UserPermissions };

export type UserRole =
  | 'site_admin'
  | 'manager_viewer'
  | 'staff_encoder'
  | 'driver_agent';

export type AdminRoleKind =
  | 'super_admin'
  | 'fleet_admin'
  | 'access_admin'
  | 'plant_admin';

export type AccountStatus = 'active' | 'inactive';

export interface User {
  id: number;
  full_name: string;
  username: string;
  email: string | null;
  phone: string | null;
  role: UserRole;
  admin_kind?: AdminRoleKind | null;
  permissions?: UserPermissions;
  status: AccountStatus;
  avatar_photo?: string | null;
  created_at: string;
  last_login_at: string | null;
}

export type GeofenceZoneType = 'plant' | 'customer' | 'warehouse' | 'restricted';

export interface Geofence {
  id: number;
  name: string;
  customer_name: string | null;
  address: string | null;
  contact_number: string | null;
  latitude: number;
  longitude: number;
  radius_m: number;
  zone_type: GeofenceZoneType;
  notes: string | null;
  is_active: number;
  last_delivered_at?: string | null;
}

export interface Customer {
  id: number;
  customer_name: string;
  province: string;
  municipality: string;
  barangay: string | null;
  address: string | null;
  contact_number: string | null;
  notes: string | null;
  status: AccountStatus;
  geofence_id?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  radius_m?: number | null;
  last_delivered_at?: string | null;
}

export interface FleetPersonnel {
  id: number;
  full_name: string;
  personnel_type: 'driver' | 'agent' | 'both';
  phone: string | null;
  status: AccountStatus;
  notes: string | null;
}

export interface DefaultRoute {
  id: number;
  route_name: string;
  route_description: string | null;
  municipalities: string | null;
  status: AccountStatus;
}

export interface BatteryHistorySample {
  recorded_at: string;
  battery_pct: number;
  battery_charging: boolean;
}

export interface FleetTruck {
  id: number;
  plate_number: string;
  truck_label: string | null;
  truck_type: string;
  default_driver_id: number | null;
  default_agent_id: number | null;
  default_route_id: number | null;
  is_custom: number;
  status: AccountStatus;
  notes: string | null;
  route_color?: string | null;
  baseline_odometer_km?: number;
  baseline_engine_hours?: number;
  battery_history_24h?: BatteryHistorySample[];
  latest_battery_pct?: number | null;
  latest_battery_charging?: boolean | null;
  latest_telemetry_at?: string | null;
}

export interface PhoneCode {
  id: number;
  display_name: string;
  truck_plate: string | null;
  unit_label: string | null;
  activation_code: string;
  phone_role: UserRole;
  assigned_user_id?: number | null;
  assigned_user_name?: string | null;
  status: 'active' | 'revoked';
  created_at: string;
}

export interface PhoneApplication {
  id: number;
  phone_code_id: number;
  display_name: string;
  truck_plate: string | null;
  unit_label: string | null;
  device_label: string;
  phone_role?: UserRole;
  assigned_user_id?: number | null;
  assigned_user_name?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  requested_at: string;
  reviewed_at: string | null;
  review_note: string | null;
  device_id: number | null;
}

export type MotionState = 'parked' | 'jitter_filtered' | 'walking_away' | 'driving';

export interface Device {
  id: number;
  user_id: number;
  user_name: string;
  role: UserRole;
  device_label: string;
  platform: string;
  status: 'active' | 'revoked';
  truck_plate: string | null;
  unit_label: string | null;
  last_seen_at: string | null;
  active_geofence_id: number | null;
  active_geofence_label: string | null;
  speed_mps: number | null;
  accuracy_m: number | null;
  heading_deg: number | null;
  battery_pct: number | null;
  battery_charging?: boolean | null;
  signal_bars?: number | null;
  signal_type?: string | null;
  signal_rtt_ms?: number | null;
  motion_state?: MotionState;
  walk_distance_m?: number | null;
  anchor_latitude?: number | null;
  anchor_longitude?: number | null;
  jitter_suppressed_count?: number;
  last_filter_reason?: string | null;
  is_sharing_live: boolean;
  tracking_paused_at?: string | null;
  zero_login_token?: string | null;
}

export interface LocationPoint {
  id: number;
  device_id: number;
  user_id: number;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  heading_deg: number | null;
  recorded_at: string;
  source: 'gps' | 'browser' | 'simulator' | 'android';
  motion_state?: MotionState;
  walk_distance_m?: number | null;
}

export interface TrackSummary {
  device_id: number;
  user_id: number;
  user_name: string;
  device_label: string;
  truck_plate: string | null;
  unit_label: string | null;
  route_color?: string | null;
  role: UserRole;
  last_seen_at: string | null;
  active_geofence_id: number | null;
  active_geofence_label: string | null;
  speed_mps: number | null;
  accuracy_m: number | null;
  heading_deg?: number | null;
  battery_pct?: number | null;
  battery_charging?: boolean | null;
  signal_bars?: number | null;
  signal_type?: string | null;
  signal_rtt_ms?: number | null;
  motion_state?: MotionState;
  walk_distance_m?: number | null;
  anchor_latitude?: number | null;
  anchor_longitude?: number | null;
  jitter_suppressed_count?: number;
  last_filter_reason?: string | null;
  is_sharing_live: boolean;
  tracking_paused_at?: string | null;
  latest: LocationPoint | null;
  points: LocationPoint[];
}

export type GeofenceEventType = 'ENTERED' | 'EXITED' | 'DWELL' | 'UNMATCHED_STOP';

export interface GeofenceEvent {
  id: number;
  device_id: number;
  device_label: string;
  truck_plate: string | null;
  driver_name: string;
  geofence_id: number | null;
  geofence_name: string;
  zone_type: GeofenceZoneType | 'unknown';
  event_type: GeofenceEventType;
  latitude: number;
  longitude: number;
  distance_m: number | null;
  dwell_seconds: number | null;
  recorded_at: string;
  auto_logged_run_id: number | null;
}

export type ExceptionAlertType =
  | 'tracking_off'
  | 'gps_lost'
  | 'gps_disabled'
  | 'low_battery'
  | 'unmatched_stop'
  | 'long_dwell'
  | 'app_closed'
  | 'mock_gps'
  | 'clock_tamper'
  | 'route_deviation'
  | 'overspeed'
  | 'cylinder_variance'
  | 'skipped_stop';

export interface ExceptionAlert {
  id: number;
  alert_date: string;
  device_id: number;
  truck_plate: string | null;
  driver_name: string;
  alert_type: ExceptionAlertType;
  severity: 'warning' | 'critical';
  title: string;
  details: string | null;
  latitude: number | null;
  longitude: number | null;
  recorded_at: string;
  resolved_at: string | null;
}

export type DispatchMessageCategory =
  | 'general'
  | 'delay'
  | 'customer_closed'
  | 'mechanical'
  | 'stock_request'
  | 'emergency'
  | 'dispatch_reply';

export interface DispatchMessage {
  id: number;
  device_id: number;
  truck_plate: string | null;
  driver_name: string;
  sender_id: number;
  sender_name: string;
  sender_role: UserRole;
  category: DispatchMessageCategory;
  body: string;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
  read_at: string | null;
}

export type DeliveryStatus =
  | 'planned'
  | 'in_progress'
  | 'completed'
  | 'pending'
  | 'partial'
  | 'cancelled'
  | 'unassigned';

export type PaymentMethod = 'cash' | 'gcash' | 'charge' | 'partial';

export interface DailyDelivery {
  id: number;
  delivery_date: string;
  customer_id: number | null;
  customer_name: string;
  municipality: string | null;
  truck_plate: string | null;
  driver_name: string | null;
  agent_name: string | null;
  planned_quantity: number | null;
  actual_quantity: number | null;
  empty_collected: number | null;
  payment_method: PaymentMethod | null;
  pod_note: string | null;
  pod_signature: string | null;
  pod_photo: string | null;
  delivered_at: string | null;
  sort_order: number;
  status: DeliveryStatus;
  remarks: string | null;
  geofence_id: number | null;
}

export type TruckRunStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';

export interface TruckRunEvent {
  id: number;
  run_id: number;
  sort_order: number;
  event_time: string;
  event_type:
    | 'departure'
    | 'arrival'
    | 'delivery_completed'
    | 'return'
    | 'stop'
    | 'geofence_enter'
    | 'geofence_exit';
  place_name: string;
  municipality: string | null;
  details: string | null;
  source: 'manual' | 'mobile' | 'geofence';
}

export interface TruckRun {
  id: number;
  run_date: string;
  truck_id: number | null;
  truck_plate: string;
  run_number: number;
  driver_name: string | null;
  agent_name: string | null;
  route_name: string | null;
  convoy_code: string | null;
  departure_time: string | null;
  arrival_time: string | null;
  load_out_full: number;
  returned_full: number | null;
  returned_empty: number | null;
  status: TruckRunStatus;
  notes: string | null;
  events: TruckRunEvent[];
}

export interface CustomerSuggestion {
  id: number;
  device_id: number;
  device_label: string;
  user_id: number;
  submitted_by: string;
  possible_name: string | null;
  notes: string | null;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  recorded_at: string;
  status: 'pending' | 'reviewing' | 'approved' | 'rejected';
}

export interface ShareLink {
  token: string;
  run_id: number | null;
  device_id: number;
  truck_plate: string;
  driver_name: string;
  label: string;
  target_geofence_id: number | null;
  target_geofence_name: string | null;
  created_at: string;
  expires_at: string;
  is_active: boolean;
}

export interface RoadStepInstruction {
  instruction: string;
  road_name: string;
  distance_m: number;
  duration_s: number;
  latitude: number;
  longitude: number;
}

export interface RoadRouteResult {
  coordinates: [number, number][];
  distance_m: number;
  duration_s: number;
  snapped: boolean;
  method?: 'osrm_match' | 'osrm_route' | 'gps_filtered';
  confidence?: number | null;
  steps?: RoadStepInstruction[];
  off_road_spurs?: [number, number][][];
}

export interface OfflineRoutePack {
  pack_version: string;
  generated_at: string;
  date: string;
  device_id: number;
  truck_plate: string | null;
  driver_name: string;
  management_phone: string;
  supervisor_pin_configured: boolean;
  run: TruckRun | null;
  stops: DailyDelivery[];
  planned_road: RoadRouteResult;
  geofences: Geofence[];
}

export interface DailyTimelineEntry {
  id: string;
  time: string;
  category: 'run' | 'geofence' | 'delivery' | 'suggestion' | 'gps' | 'alert';
  title: string;
  subtitle: string;
  truck_plate: string | null;
  driver_name: string | null;
  badge: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface DriverStopVisit {
  geofence_id: number | null;
  geofence_name: string;
  zone_type: string;
  entered_at: string;
  exited_at: string | null;
  dwell_minutes: number | null;
}

export interface DriverDailySummary {
  device_id: number;
  truck_plate: string;
  unit_label: string | null;
  driver_name: string;
  agent_name: string | null;
  route_name: string | null;
  convoy_code: string | null;
  run_status: string;
  shift_start: string | null;
  shift_end: string | null;
  active_minutes: number;
  idle_minutes?: number;
  idle_stops_count?: number;
  distance_km: number;
  engine_on_minutes: number;
  fuel_consumption_liters: number;
  gps_points_count: number;
  avg_speed_kmh: number;
  max_speed_kmh: number;
  deliveries_planned: number;
  deliveries_completed: number;
  cylinders_planned: number;
  cylinders_delivered: number;
  empties_collected: number;
  load_out_full: number;
  returned_full: number | null;
  returned_empty: number | null;
  load_variance: number;
  is_sharing_live: boolean;
  geofences_visited_count: number;
  unmatched_stops_count: number;
  alerts_count: number;
  stops_visited: DriverStopVisit[];
  timeline: DailyTimelineEntry[];
}

export type CompletedShiftScope = 'all' | '30d' | '7d' | 'date';

export interface CompletedShiftDetail {
  run_id: number;
  run_date: string;
  run_number: number;
  truck_plate: string;
  driver_name: string;
  agent_name: string | null;
  route_name: string | null;
  shift_start: string | null;
  shift_end: string | null;
  shift_minutes: number;
  distance_km: number;
  distance_source: 'gps' | 'estimated_stops' | 'none';
  idle_minutes: number;
  idle_stops_count: number;
  driving_minutes: number;
  engine_on_minutes: number;
  fuel_consumption_liters: number;
  gps_points_count: number;
  deliveries_completed: number;
  deliveries_planned: number;
  cylinders_delivered: number;
  empties_collected: number;
}

export interface DriverCompletedShiftSummary {
  driver_key: string;
  driver_name: string;
  agent_names: string[];
  truck_plates: string[];
  completed_shifts_count: number;
  total_distance_km: number;
  avg_distance_per_shift_km: number;
  total_idle_minutes: number;
  total_idle_stops_count: number;
  total_driving_minutes: number;
  total_shift_minutes: number;
  idle_share_pct: number;
  total_deliveries_completed: number;
  total_cylinders_delivered: number;
  total_empties_collected: number;
  has_estimated_distance: boolean;
  last_shift_date: string;
  shifts: CompletedShiftDetail[];
}

export interface CustomerVisitReportRow {
  key: string;
  delivery_id: number | null;
  customer_name: string;
  municipality: string | null;
  geofence_id: number | null;
  geofence_name: string | null;
  truck_plate: string | null;
  driver_name: string | null;
  agent_name: string | null;
  planned_quantity: number | null;
  actual_quantity: number | null;
  empty_collected: number | null;
  payment_method: PaymentMethod | null;
  has_pod: boolean;
  pod_note: string | null;
  pod_signature: string | null;
  pod_photo: string | null;
  delivery_status: string;
  visit_verified_by_gps: boolean;
  arrived_at: string | null;
  departed_at: string | null;
  dwell_minutes: number | null;
  remarks: string | null;
  visit_type: 'scheduled_visited' | 'scheduled_pending' | 'unscheduled_visit';
}

export interface DailyDistanceTrendSeries {
  driver_key: string;
  driver_name: string;
  truck_plates: string[];
  total_7d_km: number;
}

export interface DailyDistanceTrendPoint {
  date: string;
  label: string;
  total_km: number;
  by_driver: Record<string, number>;
}

export interface DailyReportResponse {
  ok: boolean;
  date: string;
  completed_shift_scope: CompletedShiftScope;
  totals: {
    active_drivers: number;
    total_distance_km: number;
    customers_visited: number;
    deliveries_completed: number;
    deliveries_planned: number;
    cylinders_delivered: number;
    cylinders_planned: number;
    empties_collected: number;
    load_out_total: number;
    unmatched_stops: number;
    alerts_count: number;
    suggestions_count: number;
  };
  completed_shift_totals: {
    drivers_count: number;
    completed_shifts_count: number;
    total_distance_km: number;
    total_idle_minutes: number;
    total_driving_minutes: number;
    total_shift_minutes: number;
    idle_share_pct: number;
    total_cylinders_delivered: number;
  };
  distance_trend_7d: {
    start_date: string;
    end_date: string;
    drivers: DailyDistanceTrendSeries[];
    points: DailyDistanceTrendPoint[];
  };
  completed_shift_summaries: DriverCompletedShiftSummary[];
  driver_summaries: DriverDailySummary[];
  customer_visits: CustomerVisitReportRow[];
  exception_alerts: ExceptionAlert[];
  activity_feed: DailyTimelineEntry[];
  leaderboard?: FleetLeaderboardSummary;
}

export interface AiRouteOptimizationSegment {
  stop_id: number;
  customer_name: string;
  municipality: string | null;
  planned_quantity: number | null;
  original_order: number;
  suggested_order: number;
  segment_distance_km: number;
  est_driving_minutes: number;
  traffic_level: 'low' | 'moderate' | 'heavy';
  traffic_notes: string;
  fuel_efficiency_tip: string;
}

export interface AiRouteOptimizationResult {
  truck_plate: string;
  driver_name: string | null;
  date: string;
  total_stops: number;
  original_distance_km: number;
  optimized_distance_km: number;
  distance_saved_km: number;
  percent_distance_saved: number;
  fuel_saved_liters: number;
  est_fuel_cost_savings_php: number;
  time_saved_minutes: number;
  fuel_efficiency_score: number;
  traffic_summary: string;
  ai_route_notes: string;
  segments: AiRouteOptimizationSegment[];
}

export interface DriverLeaderboardEntry {
  rank: number;
  driver_name: string;
  agent_name: string | null;
  truck_plate: string;
  unit_label: string | null;
  overall_score: number;
  tier: 'Diamond' | 'Gold' | 'Silver' | 'Bronze' | 'Developing';
  badge: string;
  deliveries_completed: number;
  deliveries_planned: number;
  completion_rate_pct: number;
  cylinders_delivered: number;
  on_time_arrivals_pct: number;
  on_time_stops_count: number;
  total_distance_km: number;
  fuel_consumption_liters: number;
  fuel_efficiency_km_per_liter: number;
  idle_minutes: number;
  idle_share_pct: number;
  active_minutes: number;
  alerts_count: number;
}

export interface FleetLeaderboardSummary {
  date: string;
  period_label: string;
  total_drivers_ranked: number;
  fleet_avg_score: number;
  fleet_avg_on_time_pct: number;
  fleet_total_deliveries: number;
  fleet_total_cylinders: number;
  fleet_total_fuel_liters: number;
  top_performers: DriverLeaderboardEntry[];
  all_drivers: DriverLeaderboardEntry[];
}

export interface GeofenceTrafficStat {
  geofence_id: number;
  name: string;
  customer_name: string | null;
  zone_type: GeofenceZoneType;
  municipality: string | null;
  latitude: number;
  longitude: number;
  radius_m: number;
  total_visits_30d: number;
  unique_trucks_count: number;
  unique_trucks: string[];
  total_dwell_minutes: number;
  avg_dwell_minutes: number;
  last_visited_at: string | null;
  traffic_rank: number;
  traffic_tier: 'high' | 'medium' | 'low' | 'none';
  heat_intensity: number;
  peak_hour_label: string | null;
}

export interface GeofenceTrafficAnalysisResponse {
  ok: boolean;
  period_days: number;
  as_of_date: string;
  total_geofences: number;
  active_geofences_with_visits: number;
  total_visits: number;
  total_dwell_hours: number;
  most_visited_geofence: {
    geofence_id: number;
    name: string;
    total_visits: number;
  } | null;
  traffic_stats: GeofenceTrafficStat[];
}

export interface GlobalSearchResult {
  trucks: Array<{
    plate_number: string;
    truck_label: string | null;
    driver_name: string | null;
    device_id: number | null;
    is_sharing_live: boolean;
  }>;
  geofences: Geofence[];
  customers: Customer[];
}

export interface AdminAuditLog {
  id: number;
  actor_user_id: number | null;
  actor_name: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string | null;
  details: string;
  created_at: string;
}

export interface AdminOverview {
  active_sessions_count: number;
  active_devices_count: number;
  revoked_devices_count: number;
  total_location_points: number;
  oldest_location_date: string | null;
  newest_location_date: string | null;
  unresolved_alerts_count: number;
  pending_phone_apps_count: number;
  pending_suggestions_count: number;
  audit_logs_count: number;
  users_by_role: Record<UserRole, number>;
  active_sessions: Array<{
    user_id: number;
    full_name: string;
    username: string;
    role: UserRole;
    admin_kind: AdminRoleKind | null;
    last_activity_ms: number;
  }>;
}

export type MaintenanceScheduleStatus = 'ok' | 'due_soon' | 'overdue';

export interface TruckTelemetryTotals {
  truck_id: number;
  truck_plate: string;
  truck_label: string | null;
  baseline_odometer_km: number;
  baseline_engine_hours: number;
  tracked_km: number;
  tracked_engine_hours: number;
  current_odometer_km: number;
  current_engine_hours: number;
  last_gps_at: string | null;
}

export interface MaintenanceSchedule {
  id: number;
  truck_id: number;
  truck_plate: string;
  service_type: string;
  interval_km: number | null;
  interval_engine_hours: number | null;
  warn_before_km: number;
  warn_before_hours: number;
  last_service_odometer_km: number;
  last_service_engine_hours: number;
  last_service_date: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  // Computed live telemetry fields
  current_odometer_km: number;
  current_engine_hours: number;
  km_since_service: number;
  hours_since_service: number;
  km_remaining: number | null;
  hours_remaining: number | null;
  trigger_reason: 'mileage' | 'engine_hours' | 'both' | null;
  status: MaintenanceScheduleStatus;
}

export interface MaintenanceLog {
  id: number;
  schedule_id: number | null;
  truck_id: number;
  truck_plate: string;
  service_type: string;
  odometer_km: number;
  engine_hours: number;
  serviced_at: string;
  performed_by: string | null;
  cost_php: number | null;
  notes: string | null;
}

export interface MaintenanceOverviewResponse {
  ok: boolean;
  trucks_telemetry: TruckTelemetryTotals[];
  schedules: MaintenanceSchedule[];
  alerts: MaintenanceSchedule[];
  logs: MaintenanceLog[];
  summary: {
    monitored_trucks: number;
    overdue_count: number;
    due_soon_count: number;
    total_schedules: number;
    total_logs: number;
  };
}

export interface TripReplayResponse {
  ok: boolean;
  truck_plate: string;
  unit_label: string | null;
  device_id: number | null;
  driver_name: string | null;
  route_color: string;
  date: string;
  start_time: string;
  end_time: string;
  points: LocationPoint[];
  road: RoadRouteResult | null;
  geofence_events: GeofenceEvent[];
  geofences: Geofence[];
  deliveries: DailyDelivery[];
  summary: {
    points_count: number;
    distance_km: number;
    engine_on_minutes: number;
    idle_minutes: number;
    fuel_liters: number;
    max_speed_kmh: number;
    avg_speed_kmh: number;
    stops_count: number;
    deliveries_completed: number;
  };
}

export interface PhoneDirectoryCustomColumn {
  key: string;
  label: string;
}

export interface PhoneDirectoryEntry {
  id: number;
  device_id: number | null;
  phone_label: string;
  handler_name: string;
  phone_number: string;
  gmail_address: string;
  app_login_username: string;
  app_password: string;
  truck_plate: string | null;
  notes: string;
  custom_fields: Record<string, string>;
  updated_by: string | null;
  updated_at: string;
}

export interface PhoneDirectoryResponse {
  ok: boolean;
  entries: PhoneDirectoryEntry[];
  custom_columns: PhoneDirectoryCustomColumn[];
  devices: Array<{
    id: number;
    device_label: string;
    user_name: string;
    truck_plate: string | null;
    role: UserRole;
    status: 'active' | 'revoked';
    is_sharing_live: boolean;
  }>;
}

export interface DailyPhoneAssignment {
  id: number;
  assignment_date: string;
  device_id: number;
  phone_label: string;
  crew_user_id: number | null;
  crew_personnel_id: number | null;
  crew_name: string;
  crew_role: UserRole;
  truck_plate: string | null;
  notes: string;
  assigned_by: string | null;
  updated_at: string;
  auto_auth_token?: string | null;
}

export interface DailyPairingCrewOption {
  key: string;
  source: 'user' | 'personnel';
  user_id: number | null;
  personnel_id: number | null;
  full_name: string;
  role: UserRole;
  subtitle: string;
}

export interface DailyPhonePairingSnapshot {
  ok: boolean;
  date: string;
  assignments: DailyPhoneAssignment[];
  devices: Array<{
    id: number;
    device_label: string;
    user_id: number;
    user_name: string;
    role: UserRole;
    truck_plate: string | null;
    status: 'active' | 'revoked';
    is_sharing_live: boolean;
    auto_auth_token?: string | null;
  }>;
  crew_options: DailyPairingCrewOption[];
  trucks: Array<{
    id: number;
    plate_number: string;
    truck_label: string | null;
  }>;
}

export type WsMessage =
  | { type: 'connected'; server_time: string }
  | { type: 'location:update'; track: TrackSummary; point: LocationPoint }
  | { type: 'geofence:event'; event: GeofenceEvent }
  | { type: 'run:update'; run: TruckRun }
  | { type: 'delivery:update'; delivery: DailyDelivery }
  | { type: 'suggestion:created'; suggestion: CustomerSuggestion }
  | { type: 'device:status'; device: Device }
  | { type: 'pairing:updated'; assignment: DailyPhoneAssignment; device?: Device | null }
  | { type: 'alert:created'; alert: ExceptionAlert }
  | { type: 'message:created'; message: DispatchMessage };

