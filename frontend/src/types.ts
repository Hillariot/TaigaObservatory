export type Lang = 'ru' | 'en';
export type Pair = [string, string];
export type Page = 'overview' | 'climate' | 'cooling' | 'engineering' | 'video' | 'history' | 'journal' | 'admin';
export interface Session { username: string; role: 'admin' | 'observer'; demo: boolean }
export interface Station { id: string; name: string; location: string; demo: boolean; pollSeconds: number; staleSeconds: number; retentionDays: number; heatCapacity: number; density: number; lastSeen: string | null }
export interface Sensor { id: string; name: string; location: string; zone: string; metric: string; unit: string; role: string | null; minimum: number | null; maximum: number | null; enabled: boolean }
export interface Reading { sensorId: string; at: string; metric: string; unit: string; value: number | null; valid: boolean; quality: string }
export interface Current { sensor: Sensor; reading: Reading | null; status: string }
export interface Zone { id: string; name: string; location: string; temperature: Current | null; humidity: Current | null; dew: number | null }
export interface Stats { average: number | null; minimum: number | null; maximum: number | null; count: number }
export interface Equipment { id: string; name: string; kind: string; sensorId: string | null }
export interface Camera { id: string; name: string; protocol: string; sourceUrl: string; gatewayUrl: string | null }
export interface EquipmentStatus { item: Equipment; current: Current | null; status: string }
export interface Cooling { window: number | null; tank: number | null; input: number | null; output: number | null; flow: number | null; delta: number | null; watts: number | null }
export interface Summary { station: Station; online: boolean; lastMeasurement: string | null; current: Current[]; sensors?: Sensor[]; zones: Zone[]; temperature: Stats; humidity: Stats; gradient: number | null; cooling: Cooling; equipment: EquipmentStatus[]; cameras: Camera[] }
export interface Point extends Stats { at: string }
export interface Series { id: string; name: string; metric: string; unit: string; points: Point[] }
export interface SeriesStats extends Stats { id: string; name: string; metric: string; unit: string }
export interface Observation { id: string; category: string; title: string; notes: string; at: string; author: string; photoIds: string[] }
export interface History { from: string; to: string; bucket: string; series: Series[]; stats: SeriesStats[]; events: Observation[] }
export interface Daily extends Stats { id: string; metric: string; unit: string; hour: number }
export interface CoolingHistory { from: string; to: string; bucket: string; points: { at: string; delta: number | null; watts: number | null }[] }
export interface AdminStation { station: Station; pollUrl: string | null; sensors: Sensor[] }
export interface Account { id: string; username: string; role: Session['role']; enabled: boolean }
export interface TechEvent { id: number; at: string; stationId: string | null; level: string; event: string; detail: string }

export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}
export async function api<T>(url: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['X-Taiga-Client'] = '1';
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api' + url, {
    method, signal, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => undefined);
    throw new ApiError(response.status, problem?.title ?? String(response.status));
  }
  return response.status === 204 ? undefined as T : response.json();
}
export const stationPath = (stationId: string) => '/stations/' + encodeURIComponent(stationId);
