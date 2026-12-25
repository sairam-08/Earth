import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, BarElement, ArcElement, Tooltip, Legend, Filler } from 'chart.js';
import { MapContainer, TileLayer, CircleMarker, Popup, useMap } from 'react-leaflet';
import Globe from 'react-globe.gl';
import { Activity, AlertTriangle, ArrowUpRight, Bell, ChevronDown, ChevronRight, CircleHelp, Clock3, Crosshair, Database, Download, Filter, Globe2, Layers3, LogIn, LogOut, MapPinned, Menu, RefreshCw, Search, ShieldCheck, Signal, SlidersHorizontal, X } from 'lucide-react';
import AdminPanel from './AdminPanel.jsx';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, ArcElement, Tooltip, Legend, Filler);
const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000/api', timeout: 25000 });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('seismic_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
const nav = [
  { key: 'overview', label: 'Overview', icon: Layers3, section: 'WORKSPACE' },
  { key: 'live', label: 'Live activity', icon: Signal, section: 'WORKSPACE', badge: 'LIVE' },
  { key: 'risk', label: 'Risk assessment', icon: ShieldCheck, section: 'ANALYSIS' },
  { key: 'history', label: 'Historical trends', icon: Activity, section: 'ANALYSIS' },
  { key: 'alerts', label: 'Alerts & thresholds', icon: Bell, section: 'MANAGEMENT' },
  { key: 'admin', label: 'Administration', icon: SlidersHorizontal, section: 'MANAGEMENT' },
];
const chartBase = { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { backgroundColor: '#101b30', padding: 11, titleColor: '#fff', bodyColor: '#b8c4d8', displayColors: false } }, scales: { x: { grid: { display: false }, border: { display: false }, ticks: { color: '#8492a8', font: { family: 'Inter', size: 10 }, maxRotation: 0 } }, y: { grid: { color: 'rgba(130,150,180,.1)' }, border: { display: false }, ticks: { color: '#8492a8', font: { family: 'Inter', size: 10 }, maxTicksLimit: 5 } } } };
const formatTime = (time) => time ? new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const riskClass = (risk) => String(risk || 'unknown').toLowerCase();

function MapView({ events }) {
  return <MapContainer center={[20, 0]} zoom={2} scrollWheelZoom className="map-canvas"><TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png" /><MapEventLayer events={events} /></MapContainer>;
}

function MapEventLayer({ events }) {
  const map = useMap();
  useEffect(() => { if (events?.length) { const points = events.filter((e) => Number.isFinite(Number(e.latitude)) && Number.isFinite(Number(e.longitude))); if (points.length > 1) map.fitBounds(points.map((e) => [e.latitude, e.longitude]), { padding: [22, 22], maxZoom: 5 }); } }, [events, map]);
  return events?.filter((e) => Number.isFinite(Number(e.latitude)) && Number.isFinite(Number(e.longitude))).map((event) => <CircleMarker key={event.id || `${event.time}-${event.longitude}`} center={[event.latitude, event.longitude]} radius={Math.max(4, Math.min(12, Number(event.magnitude || 0) * 2.1))} pathOptions={{ color: Number(event.magnitude) >= 5 ? '#ff786d' : '#f4b35f', fillColor: Number(event.magnitude) >= 5 ? '#ff786d' : '#f4b35f', fillOpacity: .82, weight: 1.5 }}><Popup><div className="map-popup"><b>M {Number(event.magnitude).toFixed(1)}</b><span>{event.place}</span><small>{formatTime(event.time)} · {Number(event.depth_km || 0).toFixed(1)} km depth</small></div></Popup></CircleMarker>);
}

function App() {
  const [active, setActive] = useState('overview');
  const [events, setEvents] = useState([]);
  const [history, setHistory] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');
  const [period, setPeriod] = useState(7);
  const [query, setQuery] = useState('');
  const [minMagnitude, setMinMagnitude] = useState(0);
  const [isMobileOpen, setMobileOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authError, setAuthError] = useState('');
  const [user, setUser] = useState(() => { try { return JSON.parse(localStorage.getItem('seismic_user') || 'null'); } catch { return null; } });
  const [riskForm, setRiskForm] = useState({ latitude: '35.68', longitude: '139.69', radius_km: '100', days: '3650' });
  const [assessment, setAssessment] = useState(null);
  const [assessing, setAssessing] = useState(false);
  const [formError, setFormError] = useState('');
  const [threshold, setThreshold] = useState('4.5');
  const [alertPlace, setAlertPlace] = useState('');
  const [adminData, setAdminData] = useState({ users: [], records: [], status: null });

  const loadData = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    setApiError('');
    try {
      const [feed, yearly, alertResult] = await Promise.all([
        api.get('/earthquakes', { params: { days: period, min_magnitude: minMagnitude, limit: 300 } }),
        api.get('/history'),
        api.get('/alerts'),
      ]);
      setEvents(feed.data.events || []);
      setHistory(yearly.data.years || []);
      setAlerts(alertResult.data.alerts || []);
    } catch (error) {
      setApiError(error.response?.data?.error || 'Could not reach the monitoring service. Check that the Flask API is running.');
    } finally { setLoading(false); }
  }, [period, minMagnitude]);

  useEffect(() => { loadData(true); }, [loadData]);
  useEffect(() => { const timer = setInterval(() => loadData(false), 60_000); return () => clearInterval(timer); }, [loadData]);
  useEffect(() => { api.get('/alerts').then(({ data }) => setAlerts(data.alerts || [])).catch(() => {}); }, [user]);
  useEffect(() => { if (active === 'admin' && user?.is_admin) api.get('/admin/summary').then(({ data }) => setAdminData(data)).catch((error) => setFormError(error.response?.data?.error || 'Admin access required.')); }, [active, user]);

  const visibleEvents = useMemo(() => events.filter((event) => `${event.place || ''}`.toLowerCase().includes(query.toLowerCase())), [events, query]);
  const magnitudes = events.map((event) => Number(event.magnitude)).filter(Number.isFinite);
  const average = magnitudes.length ? magnitudes.reduce((a, b) => a + b, 0) / magnitudes.length : 0;
  const peak = magnitudes.length ? Math.max(...magnitudes) : 0;
  const trendData = useMemo(() => {
    const buckets = new Map();
    events.forEach((event) => { const date = new Date(event.time); const key = Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); buckets.set(key, (buckets.get(key) || 0) + 1); });
    const pairs = [...buckets].reverse().slice(-10);
    return { labels: pairs.map(([label]) => label), datasets: [{ data: pairs.map(([, count]) => count), borderColor: '#e2a457', backgroundColor: 'rgba(226,164,87,.12)', fill: true, tension: .36, pointRadius: 2, pointHoverRadius: 5, borderWidth: 2 }] };
  }, [events]);
  const distribution = [magnitudes.filter((m) => m < 3).length, magnitudes.filter((m) => m >= 3 && m < 5).length, magnitudes.filter((m) => m >= 5).length];
  const distributionData = { labels: ['Below 3.0', '3.0 – 4.9', '5.0+'], datasets: [{ data: distribution.some(Boolean) ? distribution : [1, 0, 0], backgroundColor: ['#62c7a4', '#e2a457', '#e87970'], borderWidth: 0, hoverOffset: 4 }] };

  async function runAssessment(event) {
    event.preventDefault(); setAssessing(true); setFormError(''); setAssessment(null);
    try { const { data } = await api.post('/risk/assess', { latitude: Number(riskForm.latitude), longitude: Number(riskForm.longitude), radius_km: Number(riskForm.radius_km), days: Number(riskForm.days) }); setAssessment(data); }
    catch (error) { setFormError(error.response?.data?.error || 'Assessment failed. Confirm coordinates and API availability.'); }
    finally { setAssessing(false); }
  }
  async function createAlert(event) {
    event.preventDefault(); setFormError('');
    try { const { data } = await api.post('/alerts', { min_magnitude: Number(threshold), location_query: alertPlace.trim() || null }); setAlerts((items) => [data.alert, ...items]); setAlertPlace(''); }
    catch (error) { setFormError(error.response?.data?.error || 'Could not save the event notification.'); }
  }
  async function deleteAlert(id) {
    try { await api.delete(`/alerts/${id}`); setAlerts((items) => items.filter((alert) => alert.id !== id)); }
    catch (error) { setFormError(error.response?.data?.error || 'Could not remove this alert.'); }
  }
  async function authenticate(event) {
    event.preventDefault(); setFormError(''); setAuthError(''); const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries());
    try {
      const { data } = await api.post(authMode === 'login' ? '/auth/login' : '/auth/register', body);
      localStorage.setItem('seismic_token', data.token); localStorage.setItem('seismic_user', JSON.stringify(data.user)); setUser(data.user); setAuthOpen(false);
    } catch (error) { setAuthError(error.response?.data?.error || 'Account request failed.'); }
  }
  function logout() { localStorage.removeItem('seismic_token'); localStorage.removeItem('seismic_user'); setUser(null); setActive('overview'); }
  async function exportEvents() {
    const headers = ['magnitude', 'place', 'time', 'depth_km', 'latitude', 'longitude'];
    const csv = [headers.join(','), ...visibleEvents.map((event) => headers.map((key) => `"${String(event[key] ?? '').replaceAll('"', '""')}"`).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'seismic-events.csv'; anchor.click(); URL.revokeObjectURL(url);
  }

  const pageTitle = nav.find((item) => item.key === active)?.label || 'Overview';
  return <div className={`app-shell ${active === 'overview' ? 'observatory-shell' : ''}`}>
    <aside className={`sidebar ${isMobileOpen ? 'sidebar-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><Activity size={19} strokeWidth={2.4} /></div><div><strong>seismic<span>.</span></strong><small>EARTH INTELLIGENCE</small></div><button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X size={18} /></button></div>
      <div className="workspace-chip"><span className="workspace-dot" /><span>Global monitoring</span><ChevronDown size={14} /></div>
      <nav className="side-nav">{['WORKSPACE', 'ANALYSIS', 'MANAGEMENT'].map((section) => <div className="nav-section" key={section}><div className="nav-label">{section}</div>{nav.filter((item) => item.section === section).map(({ key, label, icon: Icon, badge }) => <button key={key} className={`nav-item ${active === key ? 'selected' : ''}`} onClick={() => { setActive(key); setMobileOpen(false); setFormError(''); }}><Icon size={17} strokeWidth={1.8} /><span>{label}</span>{badge && <span className="live-badge"><i />LIVE</span>}{key === 'alerts' && alerts.length > 0 && <span className="nav-count">{alerts.length}</span>}</button>)}</div>)}</nav>
      <div className="sidebar-bottom"><div className="api-status"><span className={`status-indicator ${apiError ? 'offline' : ''}`} /><div><b>{apiError ? 'API unavailable' : 'USGS feed connected'}</b><small>{apiError ? 'Retrying automatically' : 'Updates every 60 seconds'}</small></div><button className="icon-button" aria-label="Refresh data" onClick={() => loadData(true)}><RefreshCw size={15} /></button></div><div className="sidebar-user"><div className="avatar">{user?.name?.[0]?.toUpperCase() || 'G'}</div><div className="user-details"><b>{user?.name || 'Guest analyst'}</b><small>{user?.email || 'Public access'}</small></div>{user ? <button className="icon-button" onClick={logout} aria-label="Sign out"><LogOut size={15} /></button> : <button className="icon-button" onClick={() => { setAuthMode('login'); setAuthOpen(true); }} aria-label="Sign in"><LogIn size={15} /></button>}</div></div>
    </aside>
    {isMobileOpen && <button className="mobile-scrim" onClick={() => setMobileOpen(false)} aria-label="Close menu" />}
    <main className="main-area"><header className="topbar"><div className="topbar-left"><button className="icon-button hamburger" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={19} /></button><div className="breadcrumb">{active === 'overview' ? <>SEISMIC NETWORK <ChevronRight size={14} /> <b>GLOBAL OBSERVATORY</b></> : <>Monitoring <ChevronRight size={14} /> <b>{pageTitle}</b></>}</div></div>{active === 'overview' && <nav className="observatory-links" aria-label="Main navigation">{nav.slice(0, 5).map((item) => <button key={item.key} className={active === item.key ? 'active' : ''} onClick={() => setActive(item.key)}>{item.label}</button>)}</nav>}<div className="topbar-actions"><div className="system-live"><i /> SYSTEM OPERATIONAL</div><span className="topbar-divider" /><button className="icon-button notification-button" aria-label="View alerts" onClick={() => setActive('alerts')}><Bell size={17} />{alerts.length > 0 && <i />}</button><button className="topbar-user" onClick={() => user ? logout() : (setAuthMode('login'), setAuthOpen(true))}><span className="avatar small-avatar">{user?.name?.[0]?.toUpperCase() || 'G'}</span><span>{user?.name || 'Sign in'}</span><ChevronDown size={13} /></button></div></header>
      <div className={`page-content ${active === 'overview' ? 'observatory-content' : ''}`}><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> SEISMIC MONITORING PLATFORM</div><h1>{active === 'overview' ? 'Earthquake intelligence' : pageTitle}</h1><p>{active === 'overview' ? 'A clear view of global seismic activity, updated from verified event data.' : pageDescription(active)}</p></div><div className="heading-actions">{['overview', 'live', 'history'].includes(active) && <select className="period-select" value={period} onChange={(e) => setPeriod(Number(e.target.value))} aria-label="Data period"><option value="1">Past 24 hours</option><option value="7">Past 7 days</option><option value="30">Past 30 days</option></select>}<button className="button-primary" onClick={() => loadData(true)}><RefreshCw size={15} className={loading ? 'spin' : ''} /><span>Refresh data</span></button></div></div>
      {apiError && <div className="error-banner"><AlertTriangle size={16} /><span>{apiError}</span><button onClick={() => loadData(true)}>Retry</button></div>}
      {formError && <div className="error-banner"><AlertTriangle size={16} /><span>{formError}</span><button className="banner-dismiss" onClick={() => setFormError('')} aria-label="Dismiss error"><X size={15} /></button></div>}
      {active === 'overview' && <ObservatoryDashboard events={events} average={average} peak={peak} loading={loading} onSelect={setActive} onRefresh={() => loadData(true)} />}
      {active === 'live' && <LiveActivity events={visibleEvents} query={query} setQuery={setQuery} minMagnitude={minMagnitude} setMinMagnitude={setMinMagnitude} onExport={exportEvents} loading={loading} />}
      {active === 'risk' && <RiskAssessment form={riskForm} setForm={setRiskForm} onSubmit={runAssessment} result={assessment} loading={assessing} />}
      {active === 'history' && <Historical history={history} events={events} trendData={trendData} distributionData={distributionData} loading={loading} />}
      {active === 'alerts' && <Alerts alerts={alerts} events={events} threshold={threshold} setThreshold={setThreshold} place={alertPlace} setPlace={setAlertPlace} onCreate={createAlert} onDelete={deleteAlert} />}
      {active === 'admin' && <AdminPanel user={user} data={adminData} onLogin={() => { setAuthMode('login'); setAuthOpen(true); }} onRefresh={() => api.get('/admin/summary').then(({ data }) => setAdminData(data)).catch((error) => setFormError(error.response?.data?.error || 'Admin access required.'))} />}
      <footer className="page-footer"><span>Data source: U.S. Geological Survey (USGS) · OpenStreetMap</span><span><CircleHelp size={13} /> Risk categories describe historical activity, not earthquake forecasts.</span></footer>
      </div></main>
    {authOpen && <div className="modal-backdrop" onClick={() => setAuthOpen(false)}><section className="auth-modal" onClick={(e) => e.stopPropagation()}><button className="modal-close icon-button" onClick={() => setAuthOpen(false)} aria-label="Close"><X size={18} /></button><div className="brand-mark modal-mark"><Activity size={19} /></div><div className="eyebrow">SEISMIC ACCOUNT</div><h2>{authMode === 'login' ? 'Welcome back' : 'Create your account'}</h2><p>{authMode === 'login' ? 'Sign in to manage event notifications and assessments.' : 'Create an account to save your monitoring preferences.'}</p>{authError && <div className="error-banner auth-error"><AlertTriangle size={15} /><span>{authError}</span></div>}<form onSubmit={authenticate} className="auth-form">{authMode === 'register' && <label>Full name<input name="name" required minLength="2" placeholder="Alex Morgan" /></label>}<label>Email address<input name="email" type="email" required placeholder="you@example.com" /></label><label>Password<input name="password" type="password" required minLength="8" placeholder="At least 8 characters" /></label><button className="button-primary full-button" type="submit">{authMode === 'login' ? 'Sign in' : 'Create account'}<ChevronRight size={16} /></button></form><button className="text-button auth-toggle" onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setAuthError(''); }}>{authMode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}</button><div className="auth-notice">No advance earthquake warnings are issued by this platform.</div></section></div>}
  </div>;
}

function pageDescription(key) {
  return ({ live: 'Recently recorded events from the USGS earthquake catalog.', risk: 'Explore retrospective seismic activity for a selected geographic area.', history: 'Review observed event counts and magnitude patterns over time.', alerts: 'Configure notifications for newly recorded events—not advance warnings.', admin: 'Review service health, registered accounts, and stored event data.' })[key] || '';
}
function MetricCard({ icon: Icon, label, value, foot, accent, trend }) { return <article className="metric-card"><div className="metric-top"><div className={`metric-icon ${accent}`}><Icon size={17} /></div>{trend && <span className="metric-trend"><ArrowUpRight size={13} /> LIVE</span>}</div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-foot">{foot}</div></article>; }

function ObservatoryDashboard({ events, average, peak, loading, onSelect, onRefresh }) {
  const globeRef = useRef(null);
  const globeContainerRef = useRef(null);
  const [globeSize, setGlobeSize] = useState({ width: 700, height: 520 });
  const [selected, setSelected] = useState(null);
  useEffect(() => {
    const element = globeContainerRef.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => setGlobeSize({ width: Math.max(300, entry.contentRect.width), height: Math.max(310, entry.contentRect.height) }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const latest = events.slice(0, 7);
  const majorEvents = [...events].sort((a, b) => Number(b.magnitude) - Number(a.magnitude)).slice(0, 5);
  const hotspotBins = Array.from({ length: 16 }, (_, index) => {
    const west = -180 + index * 22.5;
    const count = events.filter((event) => Number(event.longitude) >= west && Number(event.longitude) < west + 22.5).length;
    return { label: `${Math.round(west)}°`, count };
  });
  const hotspotMax = Math.max(1, ...hotspotBins.map((item) => item.count));
  const peakEvent = majorEvents[0];
  const selectedEvent = selected || peakEvent;
  const eventPoints = events.filter((event) => Number.isFinite(Number(event.latitude)) && Number.isFinite(Number(event.longitude)));
  const pulsePoints = eventPoints.filter((event) => Number(event.magnitude) >= 4.5);

  return <div className="observatory-dashboard">
    <div className="observatory-title-row"><div><div className="console-kicker"><i /> GLOBAL SEISMIC ACTIVITY · USGS LIVE CATALOG</div><h1>Earth in motion<span>.</span></h1><p>Real-time observation of recorded seismic events around the planet.</p></div><div className="observatory-controls"><span className="utc-clock"><Clock3 size={13} /> {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' })}</span><button onClick={onRefresh} aria-label="Refresh seismic data" className="refresh-orbit"><RefreshCw size={14} className={loading ? 'spin' : ''} /> SYNC</button></div></div>
    <div className="observatory-statbar"><div><span>EVENTS · {events.length ? 'PAST 7 DAYS' : 'LIVE QUERY'}</span><b>{loading ? '---' : events.length.toLocaleString()}</b></div><div><span>AVG. MAGNITUDE</span><b>{events.length ? average.toFixed(1) : '—'}</b></div><div><span>STRONGEST OBSERVED</span><b>{peakEvent ? `M ${peak.toFixed(1)}` : '—'}</b></div><div><span>DATA STREAM</span><b className="stream-value"><i /> OPERATIONAL</b></div></div>
    <div className="observatory-grid">
      <section className="globe-console" aria-label="Interactive Earth seismic event globe">
        <div className="globe-topline"><span><i className="live-pulse" /> EPICENTER TRACKING</span><span>WGS 84 · {eventPoints.length} PLOTTED EVENTS</span></div>
        <div className="globe-stage" ref={globeContainerRef}>
          <div className="globe-halo" />
          <div className="orbit orbit-one" /><div className="orbit orbit-two" />
          <Globe ref={globeRef} width={globeSize.width} height={globeSize.height} backgroundColor="rgba(0,0,0,0)" globeImageUrl="https://unpkg.com/three-globe/example/img/earth-night.jpg" bumpImageUrl="https://unpkg.com/three-globe/example/img/earth-topology.png" showAtmosphere atmosphereColor="#397dce" atmosphereAltitude={0.19} onGlobeReady={() => globeRef.current?.pointOfView({ lat: 13, lng: 145, altitude: 1.72 }, 0)} hexBinPointsData={eventPoints} hexBinPointLat="latitude" hexBinPointLng="longitude" hexBinPointWeight={(point) => Math.max(0.5, Number(point.magnitude) || 1)} hexBinResolution={4} hexMargin={0.12} hexTopColor={(bin) => bin.sumWeight > 25 ? '#ff563f' : bin.sumWeight > 8 ? '#ff973f' : bin.sumWeight > 2 ? '#ffd04d' : '#63d6f4'} hexSideColor={(bin) => bin.sumWeight > 8 ? '#eb623b' : '#368cb2'} hexAltitude={(bin) => Math.min(0.035, 0.006 + bin.points.length * 0.0006)} hexBinMerge hexTransitionDuration={0} pointsData={eventPoints} pointLat="latitude" pointLng="longitude" pointAltitude={(point) => 0.012 + Math.max(0, Number(point.magnitude) || 0) * 0.003} pointRadius={(point) => Math.max(0.07, Math.min(0.17, 0.07 + (Number(point.magnitude) || 0.3) * 0.017))} pointColor={(point) => Number(point.magnitude) >= 5 ? '#ff675b' : Number(point.magnitude) >= 3.5 ? '#ffae56' : '#ffd17a'} pointResolution={10} pointsMerge={false} onPointClick={(point) => setSelected(point)} pointsTransitionDuration={250} ringsData={pulsePoints} ringLat="latitude" ringLng="longitude" ringColor={() => (t) => `rgba(255,116,77,${1 - t})`} ringMaxRadius={(point) => Math.min(2, 0.65 + Number(point.magnitude) * 0.12)} ringPropagationSpeed={0.55} ringRepeatPeriod={2200} enablePointerInteraction labelsData={majorEvents.slice(0, 3)} labelLat="latitude" labelLng="longitude" labelText={(event) => `M ${Number(event.magnitude).toFixed(1)} · ${event.place}`} labelSize={0.28} labelDotRadius={0.22} labelColor={() => '#ffb45e'} labelResolution={3} labelAltitude={0.018} />
          <div className="globe-crosshair crosshair-top">+</div><div className="globe-crosshair crosshair-bottom">+</div>
          <div className="epicenter-callouts">
            {majorEvents.slice(0, 3).map((event, index) => (
              <button type="button" className={`epicenter-callout epicenter-callout-${index + 1}`} key={event.id} onClick={() => { setSelected(event); globeRef.current?.pointOfView({ lat: event.latitude, lng: event.longitude, altitude: 1.65 }, 850); }}>
                <span className="callout-mag">M {Number(event.magnitude).toFixed(1)}</span>
                <span className="callout-place">{event.place}</span>
                <span className="callout-depth">DEPTH · {Number(event.depth_km || 0).toFixed(1)} KM</span>
              </button>
            ))}
          </div>
          <div className="globe-legend"><span className="legend-heading">MAGNITUDE</span><span><i className="legend-calm" /> &lt; 3.0</span><span><i className="legend-mid" /> 3.0 — 4.9</span><span><i className="legend-major" /> 5.0 +</span><small>Point scale ∝ magnitude</small></div>
          <div className="globe-coordinate">{selectedEvent ? `${Number(selectedEvent.latitude).toFixed(2)}° ${Number(selectedEvent.latitude) >= 0 ? 'N' : 'S'} · ${Number(selectedEvent.longitude).toFixed(2)}° ${Number(selectedEvent.longitude) >= 0 ? 'E' : 'W'}` : 'EARTH · 3D EVENT VIEW'}</div>
          <div className="globe-scanline" />
        </div>
        <div className="globe-footer"><span><i className="legend-calm" /> MINOR</span><span><i className="legend-mid" /> MODERATE</span><span><i className="legend-major" /> STRONGER OBSERVED</span><button onClick={() => onSelect('live')}>OPEN EVENT CATALOG <ChevronRight size={13} /></button></div>
      </section>
      <aside className="observatory-rail">
        <section className="rail-panel selected-event-panel"><div className="rail-heading"><span><Crosshair size={13} /> FEATURED EVENT</span><span className="data-fresh">USGS</span></div>{selectedEvent ? <><div className="featured-mag"><span>M</span>{Number(selectedEvent.magnitude).toFixed(1)}<small>MAG</small></div><b className="featured-place">{selectedEvent.place}</b><div className="featured-meta"><span><Clock3 size={12} /> {formatTime(selectedEvent.time)}</span><span><Activity size={12} /> {Number(selectedEvent.depth_km || 0).toFixed(1)} km depth</span></div><div className="featured-coordinate">{Number(selectedEvent.latitude).toFixed(3)}° / {Number(selectedEvent.longitude).toFixed(3)}°</div></> : <EmptyState loading={loading} message="No recent event returned" />}</section>
        <section className="rail-panel hotspot-panel"><div className="rail-heading"><span><Activity size={13} /> LONGITUDE DISTRIBUTION</span><span className="rail-subtitle">EVENT COUNT</span></div><div className="hotspot-bars">{hotspotBins.map((item, index) => <div className="hotspot-column" key={item.label} title={`${item.label}: ${item.count} events`}><i style={{ height: `${Math.max(3, (item.count / hotspotMax) * 100)}%`, opacity: item.count ? 0.38 + item.count / hotspotMax * 0.62 : 0.13, background: index % 3 === 1 ? '#f36c5b' : '#f6aa50' }} /><span>{index % 4 === 0 ? item.label : ''}</span></div>)}</div><div className="hotspot-caption"><span>180° W</span><span>0°</span><span>180° E</span></div></section>
        <section className="rail-panel latest-panel"><div className="rail-heading"><span><Signal size={13} /> STRONGEST IN WINDOW</span><button onClick={() => onSelect('live')}>VIEW ALL <ChevronRight size={11} /></button></div><div className="major-event-list">{majorEvents.slice(0, 4).map((event) => <button className={`major-event ${selectedEvent?.id === event.id ? 'major-selected' : ''}`} key={event.id} onClick={() => { setSelected(event); globeRef.current?.pointOfView({ lat: event.latitude, lng: event.longitude, altitude: 1.65 }, 850); }}><span className="major-mag">{Number(event.magnitude).toFixed(1)}</span><span className="major-info"><b>{event.place}</b><small>{formatTime(event.time)}</small></span><ChevronRight size={12} /></button>)}{!majorEvents.length && <EmptyState loading={loading} message="Waiting for the live catalog" />}</div></section>
        <section className="rail-panel console-note"><div className="rail-heading"><span><Database size={13} /> OBSERVATION NOTE</span><span className="console-bracket">[i]</span></div><p>This view plots <strong>recorded earthquake epicenters</strong>. Glowing rings mark stronger events in the feed; they are not forecasts or alerts.</p><button onClick={() => onSelect('risk')}>ASSESS A REGION <ChevronRight size={12} /></button></section>
      </aside>
    </div>
    <div className="observatory-bottomline"><span>DATA: USGS FDSN EVENT SERVICE</span><span>MAP SPHERE: OPEN DATA · EARTH TEXTURE</span><span>ACTIVITY IS OBSERVED, NOT PREDICTED</span></div>
  </div>;
}

function Overview({ events, allEvents, loading, average, peak, trendData, distributionData, onSeeAll }) {
  return <><div className="metric-grid"><MetricCard icon={Activity} label="EVENTS RECORDED" value={loading ? '—' : allEvents.length.toLocaleString()} foot="In the selected period" accent="amber" trend /><MetricCard icon={Globe2} label="AVERAGE MAGNITUDE" value={loading || !allEvents.length ? '—' : average.toFixed(1)} foot="Across returned events" accent="blue" /><MetricCard icon={Crosshair} label="STRONGEST EVENT" value={loading || !allEvents.length ? '—' : `M ${peak.toFixed(1)}`} foot={allEvents.length ? allEvents.reduce((a, b) => Number(b.magnitude) > Number(a.magnitude) ? b : a).place : 'No events available'} accent="red" /><MetricCard icon={MapPinned} label="MONITORED REGION" value="Global" foot="USGS earthquake catalog" accent="green" /></div>
  <div className="section-heading"><div><h2>Activity overview</h2><p>Seismic events in the selected time window</p></div><span className="updated-label"><Clock3 size={13} /> Refreshed automatically</span></div>
  <div className="dashboard-grid"><section className="panel activity-panel"><div className="panel-header"><div><h3>Event frequency</h3><p>Recorded events by occurrence date</p></div><span className="panel-tag"><i /> LIVE FEED</span></div><div className="chart-area">{allEvents.length ? <Line data={trendData} options={chartBase} /> : <EmptyState loading={loading} message="No events in this period" />}</div><div className="chart-caption"><span><i className="legend-dot amber-dot" /> Events recorded</span><span>{allEvents.length} events in view</span></div></section>
  <section className="panel distribution-panel"><div className="panel-header"><div><h3>Magnitude distribution</h3><p>Events grouped by magnitude</p></div><button className="icon-button" title="Magnitude is a logarithmic measure"><CircleHelp size={15} /></button></div><div className="donut-wrap">{allEvents.length ? <Doughnut data={distributionData} options={{ responsive: true, maintainAspectRatio: false, cutout: '77%', plugins: { legend: { display: false }, tooltip: chartBase.plugins.tooltip } }} /> : <EmptyState loading={loading} message="Waiting for event data" />}<div className="donut-center"><strong>{allEvents.length}</strong><small>events</small></div></div><div className="distribution-legend"><span><i className="legend-dot green-dot" /> Below 3.0 <b>{distributionData.datasets[0].data[0]}</b></span><span><i className="legend-dot amber-dot" /> 3.0 – 4.9 <b>{distributionData.datasets[0].data[1]}</b></span><span><i className="legend-dot red-dot" /> 5.0+ <b>{distributionData.datasets[0].data[2]}</b></span></div></section></div>
  <section className="panel map-panel"><div className="panel-header"><div><h3>Global seismic map</h3><p>Recent earthquake epicenters · marker size reflects magnitude</p></div><button className="button-quiet" onClick={onSeeAll}>View event list <ChevronRight size={14} /></button></div><div className="map-frame">{events.length ? <MapView events={events} /> : <EmptyState loading={loading} message="Map events will appear when the USGS feed is available" />}</div><div className="map-footnote"><span><i className="legend-dot amber-dot" /> M below 5</span><span><i className="legend-dot red-dot" /> M 5 and above</span><small>Map tiles © CARTO · © OpenStreetMap</small></div></section>
  <section className="panel recent-panel"><div className="panel-header"><div><h3>Latest recorded events</h3><p>Most recent USGS catalog entries</p></div><button className="button-quiet" onClick={onSeeAll}>All activity <ChevronRight size={14} /></button></div><EventTable events={events.slice(0, 5)} loading={loading} /></section>
  <div className="disclaimer-strip"><ShieldCheck size={16} /><span><b>Monitoring, not prediction.</b> Seismic activity and risk categories describe observed historical data; they do not forecast if or when an earthquake will occur.</span></div></>;
}
function EmptyState({ loading, message }) { return <div className="empty-state">{loading ? <RefreshCw className="spin" size={20} /> : <Activity size={20} />}<span>{loading ? 'Loading verified event data…' : message}</span></div>; }
function EventTable({ events, loading }) { if (loading && !events.length) return <EmptyState loading message="" />; if (!events.length) return <EmptyState loading={false} message="No events match this period." />; return <div className="table-wrap"><table><thead><tr><th>MAGNITUDE</th><th>LOCATION</th><th>DEPTH</th><th>RECORDED (LOCAL)</th><th>STATUS</th></tr></thead><tbody>{events.map((event) => <tr key={event.id}><td><span className={`magnitude-pill ${Number(event.magnitude) >= 5 ? 'mag-high' : Number(event.magnitude) >= 3 ? 'mag-mid' : 'mag-low'}`}><i />{Number(event.magnitude).toFixed(1)}</span></td><td className="location-cell"><b>{event.place || 'Location unavailable'}</b><small>{Number(event.latitude).toFixed(2)}°, {Number(event.longitude).toFixed(2)}°</small></td><td>{Number(event.depth_km || 0).toFixed(1)} km</td><td>{formatTime(event.time)}</td><td><span className="event-status"><i /> Recorded</span></td></tr>)}</tbody></table></div>; }
function LiveActivity({ events, query, setQuery, minMagnitude, setMinMagnitude, onExport, loading }) { return <><div className="panel filter-panel"><div className="filter-search"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by place or region…" aria-label="Search event locations" /></div><div className="filter-control"><Filter size={15} /><label htmlFor="mag-filter">Minimum magnitude</label><select id="mag-filter" value={minMagnitude} onChange={(e) => setMinMagnitude(Number(e.target.value))}><option value="0">All magnitudes</option><option value="2.5">M 2.5+</option><option value="3">M 3.0+</option><option value="4">M 4.0+</option><option value="5">M 5.0+</option></select></div><button className="button-quiet export-button" onClick={onExport}><Download size={14} /> Export CSV</button></div><section className="panel full-table-panel"><div className="panel-header"><div><h3>Recorded earthquake events</h3><p>{events.length} events · USGS catalog · refreshes every 60 seconds</p></div><span className="panel-tag"><i /> LIVE FEED</span></div><EventTable events={events} loading={loading} /></section><div className="info-note"><AlertTriangle size={16} /><span>Event times indicate when earthquakes were recorded by monitoring networks. This feed is not an early-warning service.</span></div></>; }
function RiskAssessment({ form, setForm, onSubmit, result, loading }) {
  return (
    <div className="risk-layout">
      <section className="panel assessment-form-panel">
        <div className="panel-header">
          <div><h3>Assessment area</h3><p>Set a coordinate and retrospective observation window.</p></div>
          <div className="metric-icon blue"><Crosshair size={17} /></div>
        </div>
        <form className="assessment-form" onSubmit={onSubmit}>
          <div className="form-row">
            <label>Latitude<input type="number" step="any" min="-90" max="90" value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} required /><small>−90° to 90°</small></label>
            <label>Longitude<input type="number" step="any" min="-180" max="180" value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} required /><small>−180° to 180°</small></label>
          </div>
          <label>Search radius<select value={form.radius_km} onChange={(e) => setForm({ ...form, radius_km: e.target.value })}><option value="50">50 km</option><option value="100">100 km</option><option value="250">250 km</option><option value="500">500 km</option></select></label>
          <label>Historical observation period<select value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })}><option value="365">Past year</option><option value="1825">Past 5 years</option><option value="3650">Past 10 years</option><option value="7300">Past 20 years</option></select></label>
          <button className="button-primary assess-button" type="submit" disabled={loading}>{loading ? <RefreshCw size={15} className="spin" /> : <Crosshair size={15} />}{loading ? 'Analyzing recorded data…' : 'Assess historical activity'}</button>
        </form>
        <div className="form-source"><Database size={14} /><span>Analysis uses historical event counts and magnitude summaries from the USGS catalog.</span></div>
      </section>
      <section className="risk-result-panel">
        {result ? (
          <div className="panel result-card">
            <div className="result-top"><div><div className="eyebrow">RETROSPECTIVE RISK INDICATOR</div><h2>Area assessment</h2></div><span className={`risk-pill ${riskClass(result.risk_category)}`}>{result.risk_category} activity</span></div>
            <p className="result-location">{Number(result.latitude).toFixed(2)}°, {Number(result.longitude).toFixed(2)}° · {result.radius_km} km radius · {result.observation_days} days</p>
            <div className="risk-score"><span>Historical activity index</span><strong>{result.activity_index ?? '—'}<small>/100</small></strong><div className="risk-meter"><i style={{ width: `${Math.max(0, Math.min(100, Number(result.activity_index) || 0))}%` }} /></div></div>
            <div className="result-stats"><div><small>EVENTS OBSERVED</small><b>{result.event_count}</b></div><div><small>MAX MAGNITUDE</small><b>{result.max_magnitude == null ? '—' : `M ${Number(result.max_magnitude).toFixed(1)}`}</b></div><div><small>MEDIAN DEPTH</small><b>{result.median_depth_km == null ? '—' : `${Number(result.median_depth_km).toFixed(1)} km`}</b></div></div>
            {result.model_confidence != null && <div className="model-confidence-panel"><b>Model vote fraction (uncalibrated)</b><strong>{(Number(result.model_confidence) * 100).toFixed(1)}%</strong></div>}
            {result.model_metrics && Object.keys(result.model_metrics).length > 0 && <div className="model-metrics-panel"><b>Holdout agreement with historical rule-derived tiers</b><div>{['macro_precision', 'macro_recall', 'macro_f1'].filter((key) => result.model_metrics[key] != null).map((key) => <span key={key}>{key.replace('macro_', '')} <strong>{Number(result.model_metrics[key]).toFixed(2)}</strong></span>)}</div><small>These metrics do not measure forecast accuracy.</small></div>}
            <div className="model-note"><ShieldCheck size={16} /><span>{result.method_note || 'This is a retrospective summary of recorded activity—not a prediction of future earthquakes.'}</span></div>
          </div>
        ) : (
          <div className="panel risk-empty"><div className="risk-illustration"><Crosshair size={29} /></div><h3>Understand observed activity</h3><p>Select an area to summarize earthquakes recorded in its vicinity. Categories are estimates based on historical activity and are not earthquake forecasts.</p><div className="risk-steps"><span><i>1</i>Choose coordinates</span><span><i>2</i>Select an observation period</span><span><i>3</i>Review the historical summary</span></div></div>
        )}
        <div className="disclaimer-strip"><CircleHelp size={16} /><span>Risk assessments do not predict the time, location, or magnitude of future earthquakes and should not be used as an emergency warning.</span></div>
      </section>
    </div>
  );
}

function Historical({ history, events, distributionData, loading }) {
  const yearData = { labels: history.map((item) => item.year), datasets: [{ data: history.map((item) => item.event_count), backgroundColor: 'rgba(226,164,87,.78)', borderRadius: 5, maxBarThickness: 32 }] };
  return <>
    <div className="metric-grid history-metrics">
      <MetricCard icon={Database} label="YEARS IN SUMMARY" value={history.length || '—'} foot="Available annual aggregates" accent="blue" />
      <MetricCard icon={Activity} label="EVENTS IN SELECTED FEED" value={events.length.toLocaleString()} foot="Current time filter" accent="amber" />
      <MetricCard icon={Globe2} label="MAGNITUDE BANDS" value="3 groups" foot="Below 3 · 3–4.9 · 5+" accent="green" />
    </div>
    <div className="dashboard-grid history-grid">
      <section className="panel activity-panel"><div className="panel-header"><div><h3>Annual catalog activity</h3><p>USGS catalog event counts by year</p></div></div><div className="chart-area history-chart">{history.length ? <Bar data={yearData} options={chartBase} /> : <EmptyState loading={loading} message="Annual summary not available yet" />}</div></section>
      <section className="panel distribution-panel"><div className="panel-header"><div><h3>Magnitude profile</h3><p>Events in the selected feed period</p></div></div><div className="donut-wrap">{events.length ? <Doughnut data={distributionData} options={{ responsive: true, maintainAspectRatio: false, cutout: '77%', plugins: { legend: { display: false }, tooltip: chartBase.plugins.tooltip } }} /> : <EmptyState loading={loading} message="No events to chart" />}<div className="donut-center"><strong>{events.length}</strong><small>events</small></div></div><div className="distribution-legend"><span><i className="legend-dot green-dot" /> Below 3.0 <b>{distributionData.datasets[0].data[0]}</b></span><span><i className="legend-dot amber-dot" /> 3.0 – 4.9 <b>{distributionData.datasets[0].data[1]}</b></span><span><i className="legend-dot red-dot" /> 5.0+ <b>{distributionData.datasets[0].data[2]}</b></span></div></section>
    </div>
    <section className="panel full-table-panel"><div className="panel-header"><div><h3>Yearly event counts</h3><p>Counts from the USGS catalog service; magnitude summary is separate.</p></div></div><div className="table-wrap"><table><thead><tr><th>YEAR</th><th>RECORDED EVENTS</th><th>MAX MAGNITUDE</th><th>DATA SOURCE</th></tr></thead><tbody>{history.map((item) => <tr key={item.year}><td><b>{item.year}</b></td><td>{Number(item.event_count).toLocaleString()}</td><td>{item.max_magnitude == null ? '—' : `M ${Number(item.max_magnitude).toFixed(1)}`}</td><td>USGS catalog</td></tr>)}</tbody></table>{!history.length && <EmptyState loading={loading} message="Annual catalog data will appear here." />}</div></section>
    <div className="info-note"><CircleHelp size={16} /><span>Catalog counts depend on network coverage, magnitude thresholds, and reporting completeness; they are not a measure of future earthquake probability.</span></div>
  </>;
}

function Alerts({ alerts, events, threshold, setThreshold, place, setPlace, onCreate, onDelete }) {
  const matchingEvents = events.filter((event) => alerts.some((alert) => Number(event.magnitude) >= Number(alert.min_magnitude) && (!alert.location_query || String(event.place || '').toLowerCase().includes(alert.location_query.toLowerCase()))));
  return <>
    <div className="alerts-intro"><div className="alerts-icon"><Bell size={21} /></div><div><h2>Event notifications</h2><p>Save thresholds for newly recorded earthquakes matching your criteria.</p></div></div>
    <div className="alerts-layout">
      <section className="panel alert-builder"><div className="panel-header"><div><h3>Create a notification rule</h3><p>Notifications describe catalog events after they are recorded.</p></div></div><form className="assessment-form" onSubmit={onCreate}><label>Minimum magnitude<select value={threshold} onChange={(e) => setThreshold(e.target.value)}><option value="2.5">M 2.5 and above</option><option value="3">M 3.0 and above</option><option value="4">M 4.0 and above</option><option value="4.5">M 4.5 and above</option><option value="5">M 5.0 and above</option><option value="6">M 6.0 and above</option></select></label><label>Location contains (optional)<input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. Japan, California" maxLength="120" /></label><button type="submit" className="button-primary assess-button"><Bell size={15} /> Save notification rule</button></form></section>
      <section className="panel saved-alerts"><div className="panel-header"><div><h3>Saved rules</h3><p>{alerts.length} active notification {alerts.length === 1 ? 'rule' : 'rules'}</p></div><span className="nav-count">{alerts.length}</span></div>{alerts.length ? <div className="alert-list">{alerts.map((alert) => <div className="alert-row" key={alert.id}><div className="alert-rule-icon"><Bell size={15} /></div><div className="alert-rule-info"><b>M {Number(alert.min_magnitude).toFixed(1)}+ {alert.location_query ? `near ${alert.location_query}` : 'worldwide'}</b><small>Newly recorded events · Created {formatTime(alert.created_at)}</small></div><button className="icon-button delete-button" onClick={() => onDelete(alert.id)} aria-label="Delete notification rule"><X size={16} /></button></div>)}</div> : <EmptyState loading={false} message="No notification rules yet." />}</section>
    </div>
    <section className="panel full-table-panel matched-events"><div className="panel-header"><div><h3>Recent recorded events matching your rules</h3><p>Matches in the currently selected feed window · refreshed with USGS catalog data</p></div><span className="nav-count">{matchingEvents.length}</span></div><EventTable events={matchingEvents.slice(0, 10)} loading={false} /></section>
    <div className="info-note"><AlertTriangle size={16} /><span>These are event notifications, not advance warnings. Delivery is limited to saved rules in this demonstration; configure a delivery provider before production use.</span></div>
  </>;
}

export default App;
