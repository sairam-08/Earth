import { useEffect, useState } from 'react';
import axios from 'axios';
import { Activity, AlertTriangle, Database, FileText, LogIn, RefreshCw, Signal, Trash2, Upload } from 'lucide-react';
import './admin.css';

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000/api' });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('seismic_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
const readableTime = (value) => value ? new Date(value).toLocaleString() : '—';

export default function AdminPanel({ user, data, onLogin, onRefresh }) {
  const [datasets, setDatasets] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState('');

  async function loadDatasets() {
    try { const { data: result } = await api.get('/admin/datasets'); setDatasets(result.datasets || []); }
    catch (requestError) { setError(requestError.response?.data?.error || 'Could not load managed datasets.'); }
  }
  useEffect(() => { if (user?.is_admin) loadDatasets(); }, [user]);

  async function uploadDataset(event) {
    event.preventDefault();
    if (!file) { setError('Choose a CSV file first.'); return; }
    setBusy(true); setError('');
    try {
      const body = new FormData(); body.append('file', file);
      await api.post('/admin/datasets', body);
      setFile(null); event.currentTarget.reset(); await loadDatasets(); await onRefresh();
    } catch (requestError) { setError(requestError.response?.data?.error || 'Dataset upload failed.'); }
    finally { setBusy(false); }
  }
  async function removeDataset(name) {
    setConfirmDelete(''); setError('');
    try { await api.delete(`/admin/datasets/${encodeURIComponent(name)}`); await loadDatasets(); await onRefresh(); }
    catch (requestError) { setError(requestError.response?.data?.error || 'Could not delete the dataset.'); }
  }
  async function removeUser(id) {
    setError('');
    try { await api.delete(`/admin/users/${id}`); await onRefresh(); }
    catch (requestError) { setError(requestError.response?.data?.error || 'Could not remove this account.'); }
  }
  async function removeRecord(id) {
    setError('');
    try { await api.delete(`/admin/records/${encodeURIComponent(id)}`); await onRefresh(); }
    catch (requestError) { setError(requestError.response?.data?.error || 'Could not remove this record.'); }
  }

  if (!user) return <div className="panel admin-gate"><ShieldCheckIcon /><h2>Administrator sign-in required</h2><p>Sign in with an account configured as an administrator to access system management.</p><button className="button-primary" onClick={onLogin}><LogIn size={15} /> Sign in</button></div>;
  if (!user.is_admin) return <div className="panel admin-gate"><ShieldCheckIcon /><h2>Restricted area</h2><p>This account does not have administrator privileges. Configure administrator credentials in the backend environment.</p></div>;

  return <>
    <div className="section-heading"><div><h2>System administration</h2><p>Manage local accounts and datasets; review service and activity summaries.</p></div><button className="button-quiet" onClick={() => { onRefresh(); loadDatasets(); }}><RefreshCw size={14} /> Refresh summary</button></div>
    {error && <div className="error-banner"><AlertTriangle size={16} /><span>{error}</span><button className="banner-dismiss" onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}
    <div className="metric-grid"><AdminMetric icon={Activity} label="DATABASE RECORDS" value={data.status?.record_count ?? '—'} foot="Locally cached earthquake events" accent="amber" /><AdminMetric icon={LogIn} label="REGISTERED USERS" value={data.status?.user_count ?? '—'} foot="SQLite accounts" accent="blue" /><AdminMetric icon={Signal} label="USGS API STATUS" value={data.status?.usgs_api_available ? 'Available' : 'Check feed'} foot="Live availability check" accent="green" /><AdminMetric icon={Database} label="MANAGED DATASETS" value={datasets.length} foot="Uploaded regional CSV files" accent="red" /></div>
    <section className="panel admin-section"><div className="panel-header"><div><h3>Registered users</h3><p>Administrator accounts are protected from removal.</p></div></div><div className="table-wrap"><table><thead><tr><th>NAME</th><th>EMAIL</th><th>ROLE</th><th>JOINED</th><th>ACTION</th></tr></thead><tbody>{data.users?.map((item) => <tr key={item.id}><td><b>{item.name}</b></td><td>{item.email}</td><td>{item.is_admin ? 'Administrator' : 'Analyst'}</td><td>{readableTime(item.created_at)}</td><td>{item.is_admin ? <span className="protected-label">Protected</span> : <button className="admin-delete" onClick={() => removeUser(item.id)} title={`Remove ${item.name}`}><Trash2 size={14} /> Remove</button>}</td></tr>)}</tbody></table>{!data.users?.length && <p className="admin-empty">No registered accounts.</p>}</div></section>
    <div className="admin-tools-grid">
      <section className="panel admin-section"><div className="panel-header"><div><h3>Dataset management</h3><p>Upload a regional summary CSV (maximum 10 MB).</p></div><FileText size={16} /></div><form className="dataset-upload" onSubmit={uploadDataset}><label className="file-picker">Choose CSV<input type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0] || null)} /></label><span className="selected-file">{file?.name || 'No file selected'}</span><button className="button-primary" type="submit" disabled={busy || !file}>{busy ? <RefreshCw className="spin" size={14} /> : <Upload size={14} />}{busy ? 'Uploading…' : 'Upload dataset'}</button></form><div className="managed-datasets">{datasets.map((item) => <div className="managed-dataset" key={item.name}><div><b>{item.name}</b><small>{(item.size_bytes / 1024).toFixed(1)} KB · {readableTime(item.updated_at)}</small></div>{confirmDelete === item.name ? <span className="confirm-delete"><button onClick={() => removeDataset(item.name)}>Confirm</button><button onClick={() => setConfirmDelete('')}>Cancel</button></span> : <button className="icon-button delete-button" onClick={() => setConfirmDelete(item.name)} aria-label={`Delete ${item.name}`}><Trash2 size={14} /></button>}</div>)}{!datasets.length && <p className="admin-empty">No managed CSV files yet.</p>}</div><p className="admin-hint">Uploads are stored locally for review. Train/evaluate a model separately; synthetic examples are not used for live assessments.</p></section>
      <section className="panel admin-section"><div className="panel-header"><div><h3>Recent system activity</h3><p>Latest account and system actions</p></div><Activity size={16} /></div><div className="activity-log">{data.activity?.map((item) => <div className="activity-log-row" key={item.id}><i /><div><b>{item.action.replaceAll('_', ' ')}</b><small>{item.details}{item.user_name ? ` · ${item.user_name}` : ''}</small></div><time>{readableTime(item.created_at)}</time></div>)}{!data.activity?.length && <p className="admin-empty">No activity has been recorded yet.</p>}</div></section>
    </div>
    <section className="panel admin-section"><div className="panel-header"><div><h3>Recently cached earthquake records</h3><p>USGS event records saved by feed and assessment requests</p></div></div><div className="table-wrap"><table><thead><tr><th>MAGNITUDE</th><th>LOCATION</th><th>TIME</th><th>ACTION</th></tr></thead><tbody>{data.records?.map((record) => <tr key={record.id}><td>M {Number(record.magnitude).toFixed(1)}</td><td>{record.place}</td><td>{readableTime(record.time)}</td><td><button className="admin-delete" onClick={() => removeRecord(record.id)}><Trash2 size={14} /> Remove</button></td></tr>)}</tbody></table>{!data.records?.length && <p className="admin-empty">No earthquake records cached.</p>}</div></section>
  </>;
}
function AdminMetric({ icon: Icon, label, value, foot, accent }) { return <article className="metric-card"><div className="metric-top"><div className={`metric-icon ${accent}`}><Icon size={17} /></div></div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-foot">{foot}</div></article>; }
function ShieldCheckIcon() { return <Database size={30} />; }
