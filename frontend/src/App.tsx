import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle, ArrowRight, Bell, Boxes, Check, CheckCircle2, ChevronRight, ClipboardList, Clock3,
  Download, FileBarChart, FileText, GitBranch, History, Info, LayoutDashboard, Mail, Menu, MessageSquare, Moon,
  PackagePlus, Pencil, Pill, Plus, Printer, Radio, RefreshCw, RotateCcw,
  Search, Send, Settings, Shield, ShieldAlert, ShoppingBag, Store, Sun, Trash2, TrendingUp, Truck, User, X, Zap
} from 'lucide-react';
import { api, daysLeft, formatPhone, getPhoneError, getEmailError, sanitizePhoneInput } from './data';

type Page = 'Overview' | 'Inventory' | 'Medicines' | 'Suppliers' | 'Purchases' | 'Sales' | 'Expiry' | 'Reports' | 'Activity' | 'Traceability' | 'CustomerDetail' | 'Alerts' | 'ActionCentre' | 'SafetyNotices';
type Row = Record<string, unknown>;
type Toast = { message: string; kind: 'success' | 'error' } | null;
type FormMode = 'sale' | 'purchase' | 'medicine' | 'supplier';
type Dataset = {
  medicines: Row[]; categories: Row[]; batches: Row[]; suppliers: Row[];
  purchases: Row[]; sales: Row[]; alerts: Row[]; inventory: Row[];
  nearExpiry: Row[]; expired: Row[]; lowStock: Row[]; auditLogs: Row[];
  salesTrend: Row[]; expiryBreakdown: Row[];
  stores: Row[]; shopkeepers: Row[];
};
type SearchResults = { medicines: Row[]; batches: Row[]; suppliers: Row[]; customers: Row[] };

const emptyData: Dataset = {
  medicines: [], categories: [], batches: [], suppliers: [], purchases: [], sales: [],
  alerts: [], inventory: [], nearExpiry: [], expired: [], lowStock: [], auditLogs: [],
  salesTrend: [], expiryBreakdown: [],
  stores: [], shopkeepers: []
};
const value = (row: Row, key: string) => row[key];
const stringValue = (row: Row, key: string) => String(value(row, key) ?? '');
const numberValue = (row: Row, key: string) => Number(value(row, key) ?? 0);
const formatDate = (date: unknown) => date
  ? new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(String(date)))
  : '—';
const money = (amount: unknown) => `₹${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const navigation: { page: Page; icon: typeof Pill; label?: string }[] = [
  { page: 'Overview', icon: LayoutDashboard }, { page: 'ActionCentre', icon: Zap, label: 'Action Centre' },
  { page: 'SafetyNotices', icon: ShieldAlert, label: 'Safety Notices' },
  { page: 'Inventory', icon: Boxes }, { page: 'Medicines', icon: Pill },
  { page: 'Suppliers', icon: Truck }, { page: 'Purchases', icon: PackagePlus },
  { page: 'Sales', icon: ShoppingBag }, { page: 'Traceability', icon: GitBranch },
  { page: 'Expiry', icon: Clock3 }, { page: 'Alerts', icon: Bell },
  { page: 'Reports', icon: FileBarChart }, { page: 'Activity', icon: History }
];

function StockState({ expiry, quantity }: { expiry: unknown; quantity?: unknown }) {
  const days = daysLeft(String(expiry));
  const empty = Number(quantity ?? 1) === 0;
  const label = empty ? 'Depleted' : days < 0 ? 'Expired' : days <= 30 ? `${days}d left` : 'Healthy';
  const state = empty ? 'neutral' : days < 0 ? 'danger' : days <= 30 ? 'warning' : 'success';
  return <span className={`status-pill ${state}`}><i />{label}</span>;
}

function Modal({ title, eyebrow, children, onClose }: { title: string; eyebrow: string; children: ReactNode; onClose: () => void }) {
  return <div className="dialog-backdrop" onMouseDown={event => event.target === event.currentTarget && onClose()}>
    <div className="action-dialog" role="dialog" aria-modal="true" aria-label={title}>
      <div className="dialog-head"><div><span>{eyebrow}</span><h2>{title}</h2></div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={19} /></button>
      </div>{children}
    </div>
  </div>;
}

function PaymentBadge({ status }: { status: string }) {
  const s = String(status || 'DUE').toUpperCase();
  const cls = s === 'PAID' ? 'success' : s === 'PARTIAL' ? 'warning' : 'danger';
  const label = s === 'PAID' ? 'Paid' : s === 'PARTIAL' ? 'Partial' : 'Due';
  return <span className={`status-pill ${cls}`}><i />{label}</span>;
}

function PaymentModal({ kind, row, onClose, onSuccess }: {
  kind: 'purchase' | 'sale'; row: Row; onClose: () => void; onSuccess: (msg: string) => Promise<void>;
}) {
  const idKey = kind === 'purchase' ? 'PURCHASE_ID' : 'SALE_ID';
  const id = numberValue(row, idKey);
  const outstanding = numberValue(row, 'OUTSTANDING_AMOUNT');
  const [amount, setAmount] = useState(String(outstanding > 0 ? outstanding : ''));
  const [mode, setMode] = useState(kind === 'purchase' ? 'BANK_TRANSFER' : 'CASH');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const numAmount = Number(amount);
      if (!numAmount || numAmount <= 0) throw new Error('Please enter a valid amount');
      const endpoint = kind === 'purchase' ? `/purchases/${id}/payments` : `/sales/${id}/payments`;
      const res = await api<{ message: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ amount: numAmount, payment_mode: mode, notes: notes.trim() || undefined })
      });
      await onSuccess(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record payment');
    } finally {
      setSaving(false);
    }
  };

  const title = kind === 'purchase' ? `Payment for Purchase Receipt #${id}` : `Customer Payment for Sale #${id}`;
  const eyebrow = kind === 'purchase' ? 'Supplier Payment' : 'Customer Payment';

  return <Modal title={title} eyebrow={eyebrow} onClose={onClose}>
    <form onSubmit={submit}>
      <div className="form-grid">
        <div>
          <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)', display: 'block', textTransform: 'uppercase', marginBottom: 4 }}>
            {kind === 'purchase' ? 'Supplier / Invoice' : 'Customer / Medicine'}
          </span>
          <strong style={{ fontSize: 13, color: 'var(--ink)' }}>
            {kind === 'purchase'
              ? `${stringValue(row, 'SUPPLIER_NAME')} (Inv: ${stringValue(row, 'INVOICE_NUMBER')})`
              : `${stringValue(row, 'CUSTOMER_NAME')} — ${stringValue(row, 'MEDICINE_NAME')}`}
          </strong>
        </div>
        <div>
          <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--muted)', display: 'block', textTransform: 'uppercase', marginBottom: 4 }}>
            Total / Balance Due
          </span>
          <strong style={{ fontSize: 13, color: 'var(--ink)' }}>
            {money(value(row, kind === 'purchase' ? 'TOTAL_AMOUNT' : 'SUBTOTAL'))} / <span style={{ color: '#ae463d' }}>{money(outstanding)}</span>
          </strong>
        </div>
        <label>
          <span>Payment amount (₹)</span>
          <input
            type="number"
            step="0.01"
            min="0.01"
            max={outstanding > 0 ? outstanding : undefined}
            value={amount}
            onChange={e => setAmount(e.target.value)}
            required
          />
        </label>
        <label>
          <span>Payment mode</span>
          <select value={mode} onChange={e => setMode(e.target.value)}>
            {kind === 'purchase' ? (
              <>
                <option value="BANK_TRANSFER">BANK TRANSFER</option>
                <option value="UPI">UPI</option>
                <option value="CHEQUE">CHEQUE</option>
                <option value="CASH">CASH</option>
              </>
            ) : (
              <>
                <option value="CASH">CASH</option>
                <option value="UPI">UPI</option>
                <option value="CARD">CARD</option>
                <option value="OTHER">OTHER</option>
              </>
            )}
          </select>
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          <span>Notes / Reference</span>
          <input
            type="text"
            placeholder="e.g. Reference number, cheque no, transaction id"
            value={notes}
            onChange={e => setNotes(e.target.value)}
          />
        </label>
      </div>
      {error && <div className="form-error"><AlertTriangle size={16} />{error}</div>}
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary-button" disabled={saving} type="submit">
          {saving ? 'Recording…' : 'Save payment'}
        </button>
      </div>
    </form>
  </Modal>;
}

/* ---- Sparkline SVG for KPI cards ---- */
function Sparkline({ data, color = '#38a373' }: { data: number[]; color?: string }) {
  if (data.length < 2) return null;
  const max = Math.max(...data, 1);
  const min = Math.min(...data, 0);
  const range = max - min || 1;
  const w = 80; const h = 28;
  const points = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / range) * h}`).join(' ');
  return <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="sparkline"><polyline points={points} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

/* ---- Donut chart for expiry breakdown ---- */
function DonutChart({ segments }: { segments: { label: string; value: number; color: string }[] }) {
  const total = segments.reduce((s, seg) => s + seg.value, 0);
  if (total === 0) return <div className="empty-inline"><ClipboardList size={22} /><span>No batch data.</span></div>;
  const r = 50; const cx = 60; const cy = 60; const sw = 18;
  let cumulative = 0;
  const paths = segments.filter(s => s.value > 0).map((seg) => {
    const frac = seg.value / total;
    const startAngle = cumulative * 2 * Math.PI - Math.PI / 2;
    cumulative += frac;
    const endAngle = cumulative * 2 * Math.PI - Math.PI / 2;
    const largeArc = frac > 0.5 ? 1 : 0;
    const x1 = cx + r * Math.cos(startAngle); const y1 = cy + r * Math.sin(startAngle);
    const x2 = cx + r * Math.cos(endAngle); const y2 = cy + r * Math.sin(endAngle);
    return <path key={seg.label} d={`M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`}
      fill="none" stroke={seg.color} strokeWidth={sw} />;
  });
  return <div className="donut-wrap">
    <svg viewBox="0 0 120 120" width={120} height={120}>{paths}</svg>
    <div className="donut-legend">{segments.filter(s => s.value > 0).map(s => (
      <div key={s.label}><span className="legend-dot" style={{ background: s.color }} />{s.label}: {s.value}</div>
    ))}</div>
  </div>;
}

/* ---- Bar chart for sales trend ---- */
function SalesTrendChart({ data }: { data: Row[] }) {
  if (!data.length) return <div className="empty-inline"><ClipboardList size={22} /><span>No trend data.</span></div>;
  const max = Math.max(...data.map(d => numberValue(d, 'TOTAL')), 1);
  return <div className="trend-bars">{data.map((d, i) => {
    const pct = (numberValue(d, 'TOTAL') / max) * 100;
    const dateStr = String(value(d, 'SALE_DATE') ?? '');
    const day = dateStr ? new Date(dateStr).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' }) : '';
    return <div key={i} className="trend-bar-col">
      <div className="trend-bar-track"><div className="trend-bar-fill" style={{ height: `${Math.max(pct, 2)}%` }} /></div>
      <span className="trend-bar-amt">{money(value(d, 'TOTAL'))}</span>
      <span className="trend-bar-day">{day}</span>
    </div>;
  })}</div>;
}

/* ---- Stock progress bar ---- */
function StockBar({ current, reorder }: { current: number; reorder: number }) {
  const target = Math.max(reorder * 2, current, 1);
  const pct = Math.min((current / target) * 100, 100);
  const color = current < reorder ? '#ae463d' : current < reorder * 1.5 ? '#b77119' : '#38a373';
  return <div className="stock-bar-track"><div className="stock-bar-fill" style={{ width: `${pct}%`, background: color }} /></div>;
}

export default function App() {
  const [page, setPage] = useState<Page>('Overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [form, setForm] = useState<FormMode | ''>('');
  const [editRow, setEditRow] = useState<Row | null>(null);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<Toast>(null);
  const [data, setData] = useState<Dataset>(emptyData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dark, setDark] = useState(() => localStorage.getItem('medledger-dark') === '1');
  const [trendDays, setTrendDays] = useState(7);
  const [customerDetail, setCustomerDetail] = useState<{ id: number; name: string } | null>(null);
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [prefillPurchase, setPrefillPurchase] = useState<Record<string, string> | null>(null);
  const [paymentRow, setPaymentRow] = useState<{ kind: 'purchase' | 'sale'; row: Row } | null>(null);
  const [invoiceSaleId, setInvoiceSaleId] = useState<number | null>(null);
  const [safetyNoticeTarget, setSafetyNoticeTarget] = useState<number | null>(null);
  const [notifications, setNotifications] = useState<Row[]>([]);
  const [notifUnreadCount, setNotifUnreadCount] = useState<number>(0);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [notifDropdownOpen, setNotifDropdownOpen] = useState(false);

  // Dark mode
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('medledger-dark', dark ? '1' : '0');
  }, [dark]);

  // Ctrl+K shortcut
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); searchRef.current?.focus(); setSearchOpen(true); }
      if (e.key === 'Escape') { setSearchOpen(false); setSearchResults(null); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const notify = (message: string, kind: 'success' | 'error' = 'success') => {
    setToast({ message, kind });
    window.setTimeout(() => setToast(null), 3200);
  };

  const loadTrend = useCallback(async (days: number) => {
    try {
      const [salesTrend, expiryBreakdown] = await Promise.all([
        api<Row[]>(`/reports/sales-trend?days=${days}`),
        api<Row[]>('/reports/expiry-breakdown')
      ]);
      setData(prev => ({ ...prev, salesTrend, expiryBreakdown }));
    } catch { /* ignore */ }
  }, []);

  async function load() {
    try {
      setLoading(true); setError('');
      const [medicines, categories, batches, suppliers, purchases, sales, alerts, inventory, nearExpiry, expired, lowStock, auditLogs, salesTrend, expiryBreakdown, stores, shopkeepers] = await Promise.all([
        api<Row[]>('/medicines'), api<Row[]>('/categories'), api<Row[]>('/batches'), api<Row[]>('/suppliers'),
        api<Row[]>('/purchases'), api<Row[]>('/sales'), api<Row[]>('/alerts'), api<Row[]>('/reports/inventory'),
        api<Row[]>('/reports/near-expiry'), api<Row[]>('/reports/expired'), api<Row[]>('/reports/low-stock'),
        api<Row[]>('/audit-logs'), api<Row[]>(`/reports/sales-trend?days=${trendDays}`), api<Row[]>('/reports/expiry-breakdown'),
        api<Row[]>('/stores'), api<Row[]>('/shopkeepers')
      ]);

      let notifRes: { notifications: Row[]; unreadCount: number } = { notifications: [], unreadCount: 0 };
      try {
        notifRes = await api<{ notifications: Row[]; unreadCount: number }>('/notifications');
        setNotifError(null);
      } catch (notifErr) {
        const msg = notifErr instanceof Error ? notifErr.message : 'Failed to load notifications';
        setNotifError(msg);
        notify(msg, 'error');
      }

      setData({ medicines, categories, batches, suppliers, purchases, sales, alerts, inventory, nearExpiry, expired, lowStock, auditLogs, salesTrend, expiryBreakdown, stores, shopkeepers });
      setNotifications(notifRes.notifications || []);
      setNotifUnreadCount(notifRes.unreadCount || 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to connect');
    } finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  // Global search with 300ms debounce
  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setSearchResults(null); return; }
    try {
      const results = await api<SearchResults>(`/search?q=${encodeURIComponent(q)}`);
      setSearchResults(results);
      setSearchOpen(true);
    } catch { setSearchResults(null); }
  }, []);

  const onSearchChange = (val: string) => {
    setSearch(val);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => doSearch(val), 300);
  };

  const totalUnits = useMemo(() => data.batches.reduce((sum, batch) => sum + numberValue(batch, 'QUANTITY_AVAILABLE'), 0), [data.batches]);
  const retailValue = useMemo(() => data.batches.reduce((sum, batch) => sum + numberValue(batch, 'QUANTITY_AVAILABLE') * numberValue(batch, 'SELLING_PRICE'), 0), [data.batches]);
  const activeAlerts = data.alerts.filter(alert => stringValue(alert, 'STATUS') === 'ACTIVE');
  const urgentCount = data.nearExpiry.length + data.expired.length;

  // Trend data for sparklines
  const trendAmounts = useMemo(() => data.salesTrend.map(d => numberValue(d, 'TOTAL')), [data.salesTrend]);
  const expirySegments = useMemo(() => {
    const colors: Record<string, string> = { 'Expired': '#ae463d', 'Under 30 days': '#b77119', '30–90 days': '#5ba0d6', 'Safe (90+ days)': '#38a373' };
    return data.expiryBreakdown.map(d => ({
      label: stringValue(d, 'CATEGORY'),
      value: numberValue(d, 'UNITS'),
      color: colors[stringValue(d, 'CATEGORY')] ?? '#888'
    }));
  }, [data.expiryBreakdown]);

  const changePage = (next: Page) => { setPage(next); setSearch(''); setMenuOpen(false); setSearchOpen(false); setSearchResults(null); setCustomerDetail(null); };
  async function refreshAlerts() {
    try { await api('/alerts/generate', { method: 'POST' }); await load(); notify('Expiry alerts refreshed'); }
    catch (caught) { notify(caught instanceof Error ? caught.message : 'Unable to refresh alerts', 'error'); }
  }
  async function resolveAlert(id: unknown, reason = 'Sold out', note = '') {
    try {
      await api(`/alerts/${Number(id)}/resolve`, {
        method: 'PATCH',
        body: JSON.stringify({ reason, note })
      });
      await load();
      notify('Resolved. View it under Status: Resolved');
    }
    catch (caught) { notify(caught instanceof Error ? caught.message : 'Unable to resolve alert', 'error'); }
  }

  const resolveNotification = async (id: number, reason: string, note = '') => {
    try {
      await api(`/notifications/${id}/resolve`, {
        method: 'PATCH',
        body: JSON.stringify({ reason, note })
      });
      await load();
      notify('Resolved. View it under Status: Resolved');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed to resolve notification', 'error');
    }
  };

  const markNotificationRead = async (id: number) => {
    try {
      await api(`/notifications/${id}/read`, { method: 'PATCH' });
      setNotifications(prev => prev.map(n => numberValue(n, 'NOTIFICATION_ID') === id ? { ...n, STATUS: 'READ', status: 'READ' } : n));
      setNotifUnreadCount(c => Math.max(0, c - 1));
      notify('Notification marked as read');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed to mark read', 'error');
    }
  };

  const snoozeNotification = async (id: number, days = 3) => {
    try {
      await api(`/notifications/${id}/snooze`, { method: 'PATCH', body: JSON.stringify({ days }) });
      setNotifications(prev => prev.filter(n => numberValue(n, 'NOTIFICATION_ID') !== id));
      setNotifUnreadCount(c => Math.max(0, c - 1));
      notify(`Snoozed for ${days} days`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed to snooze', 'error');
    }
  };

  const markAllNotificationsRead = async () => {
    try {
      await api('/notifications/read-all', { method: 'POST' });
      setNotifications(prev => prev.map(n => ({ ...n, STATUS: 'READ', status: 'READ' })));
      setNotifUnreadCount(0);
      notify('All notifications marked as read');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed to mark all read', 'error');
    }
  };

  const refreshNotifications = async () => {
    try {
      await api('/notifications/refresh', { method: 'POST' });
      await load();
      notify('Notifications & inventory alerts refreshed');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Failed to refresh notifications', 'error');
    }
  };

  async function deleteMaster(kind: 'medicine' | 'supplier', row: Row) {
    const idKey = kind === 'medicine' ? 'MEDICINE_ID' : 'SUPPLIER_ID';
    const labelKey = kind === 'medicine' ? 'MEDICINE_NAME' : 'SUPPLIER_NAME';
    const id = Number(value(row, idKey));
    const label = stringValue(row, labelKey);
    if (!window.confirm(`Delete ${label}? Records already used by transaction history are protected.`)) return;
    try {
      const result = await api<{ message: string }>(`/${kind}s/${id}`, { method: 'DELETE' });
      await load(); notify(result.message);
    } catch (caught) { notify(caught instanceof Error ? caught.message : 'Unable to delete record', 'error'); }
  }
  function editMaster(kind: 'medicine' | 'supplier', row: Row) {
    setEditRow(row); setForm(kind);
  }
  function openCustomerDetail(customerId: number, customerName: string) {
    setCustomerDetail({ id: customerId, name: customerName });
    setPage('CustomerDetail');
    setSearchOpen(false);
    setSearchResults(null);
  }

  // Handle search result click
  const handleSearchClick = (type: string, row: Row) => {
    setSearchOpen(false); setSearchResults(null); setSearch('');
    if (type === 'medicine') changePage('Medicines');
    else if (type === 'batch') changePage('Inventory');
    else if (type === 'supplier') changePage('Suppliers');
    else if (type === 'customer') openCustomerDetail(numberValue(row, 'CUSTOMER_ID'), stringValue(row, 'CUSTOMER_NAME'));
  };

  const hasSearchResults = searchResults && (searchResults.medicines.length || searchResults.batches.length || searchResults.suppliers.length || searchResults.customers.length);

  return <div className={`app-shell${dark ? ' dark' : ''}`}>
    <aside className={menuOpen ? 'sidebar open' : 'sidebar'}>
      <div className="brand"><span className="brand-mark"><Pill size={22} /></span><div><strong>MedLedger</strong><small>Pharmacy operations</small></div></div>
      <nav aria-label="Main navigation">
        <span className="nav-label">Workspace</span>
        {navigation.map(({ page: item, icon: Icon, label }) => <button key={item} className={page === item ? 'active' : ''} onClick={() => changePage(item)}>
          <Icon size={18} /><span>{label || item}</span>{item === 'Expiry' && activeAlerts.length > 0 && <em>{activeAlerts.length}</em>}{item === 'Alerts' && notifUnreadCount > 0 && <em>{notifUnreadCount}</em>}
        </button>)}
      </nav>
      <div className="sidebar-foot-actions">
        <button className="dark-toggle" onClick={() => setDark(d => !d)} title={dark ? 'Light mode' : 'Dark mode'}>{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
      </div>
      <div className="sidebar-foot"><span className={error ? 'connection-dot offline' : 'connection-dot'} /><div><strong>{error ? 'Connection unavailable' : 'Systems online'}</strong><small>{error ? 'Check API and Oracle' : 'Inventory is live'}</small></div></div>
    </aside>
    {menuOpen && <button className="menu-shade" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}

    <div className="main-shell">
      <header className="topbar">
        <button className="mobile-menu icon-button" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Menu size={21} /></button>
        <div className="search-box" style={{ position: 'relative' }}>
          <Search size={17} />
          <input ref={searchRef} value={search} onChange={event => onSearchChange(event.target.value)}
            onFocus={() => { if (search.trim()) setSearchOpen(true); }}
            placeholder="Search medicines, batches, suppliers… (Ctrl+K)" aria-label="Global search" />
          <kbd className="search-kbd">⌘K</kbd>
          {searchOpen && hasSearchResults && <div className="search-dropdown">
            {searchResults!.medicines.length > 0 && <div className="search-group"><span className="search-group-label"><Pill size={13} /> Medicines</span>
              {searchResults!.medicines.map(r => <button key={numberValue(r, 'MEDICINE_ID')} className="search-result" onClick={() => handleSearchClick('medicine', r)}><strong>{stringValue(r, 'MEDICINE_NAME')}</strong><small>{stringValue(r, 'GENERIC_NAME')} {stringValue(r, 'STRENGTH')}</small></button>)}
            </div>}
            {searchResults!.batches.length > 0 && <div className="search-group"><span className="search-group-label"><Boxes size={13} /> Batches</span>
              {searchResults!.batches.map(r => <button key={numberValue(r, 'BATCH_ID')} className="search-result" onClick={() => handleSearchClick('batch', r)}><strong>{stringValue(r, 'BATCH_NUMBER')}</strong><small>{stringValue(r, 'MEDICINE_NAME')} · {numberValue(r, 'QUANTITY_AVAILABLE')} units</small></button>)}
            </div>}
            {searchResults!.suppliers.length > 0 && <div className="search-group"><span className="search-group-label"><Truck size={13} /> Suppliers</span>
              {searchResults!.suppliers.map(r => <button key={numberValue(r, 'SUPPLIER_ID')} className="search-result" onClick={() => handleSearchClick('supplier', r)}><strong>{stringValue(r, 'SUPPLIER_NAME')}</strong><small>{stringValue(r, 'CONTACT_PERSON')}</small></button>)}
            </div>}
            {searchResults!.customers.length > 0 && <div className="search-group"><span className="search-group-label"><User size={13} /> Customers</span>
              {searchResults!.customers.map(r => <button key={numberValue(r, 'CUSTOMER_ID')} className="search-result" onClick={() => handleSearchClick('customer', r)}><strong>{stringValue(r, 'CUSTOMER_NAME')}</strong><small>{formatPhone(stringValue(r, 'PHONE')) || stringValue(r, 'EMAIL')}</small></button>)}
            </div>}
          </div>}
        </div>
        <div className="notification-btn-wrap">
          <button className="icon-button" onClick={() => setNotifDropdownOpen(o => !o)} aria-label="Notifications" title="Notifications">
            <Bell size={18} />
            {notifUnreadCount > 0 && <span className="notification-badge">{notifUnreadCount}</span>}
          </button>
          {notifDropdownOpen && (
            <div className="notification-dropdown">
              <div className="notification-dropdown-head">
                <strong><Bell size={14} /> Notifications {notifUnreadCount > 0 ? `(${notifUnreadCount} unread)` : ''}</strong>
                {notifUnreadCount > 0 && (
                  <button className="notification-action-link" onClick={() => void markAllNotificationsRead()}>
                    Mark all read
                  </button>
                )}
              </div>
              <div style={{ maxHeight: '340px', overflowY: 'auto' }}>
                {notifications.length ? (
                  notifications.slice(0, 10).map(n => (
                    <div key={stringValue(n, 'NOTIFICATION_ID')} className={`notification-item ${stringValue(n, 'STATUS') === 'UNREAD' ? 'unread' : ''}`}>
                      <div className="notification-item-header">
                        <span className="notification-item-title">{stringValue(n, 'TITLE')}</span>
                        <span className={`status-pill ${getNotificationPillClass(stringValue(n, 'TYPE'))}`} style={{ fontSize: '9px', padding: '1px 6px' }}>
                          {formatNotifType(stringValue(n, 'TYPE'))}
                        </span>
                      </div>
                      <p className="notification-item-msg">{stringValue(n, 'MESSAGE')}</p>
                      <div className="notification-item-foot">
                        <span>{stringValue(n, 'CREATED_DATE')}</span>
                        <div className="notification-actions-inline">
                          {stringValue(n, 'STATUS') === 'UNREAD' && (
                            <button className="notification-action-link" onClick={() => void markNotificationRead(numberValue(n, 'NOTIFICATION_ID'))}>
                              Mark read
                            </button>
                          )}
                          <button className="notification-action-link" onClick={() => void snoozeNotification(numberValue(n, 'NOTIFICATION_ID'), 3)}>
                            Snooze (3d)
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <p style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: '12px' }}>
                    No notifications to show.
                  </p>
                )}
              </div>
              <div className="notification-dropdown-foot">
                <button className="notification-action-link" onClick={() => { setNotifDropdownOpen(false); changePage('Alerts'); }}>
                  View all in Alerts →
                </button>
                <button className="notification-action-link" onClick={() => { setNotifDropdownOpen(false); changePage('ActionCentre'); }}>
                  Action Centre →
                </button>
              </div>
            </div>
          )}
        </div>
        <button className="icon-button refresh" onClick={() => void load()} aria-label="Refresh data"><RefreshCw size={18} /></button>
        <button className="primary-button" onClick={() => setForm('sale')}><Plus size={17} />New sale</button>
      </header>

      <main onClick={() => { setSearchOpen(false); setNotifDropdownOpen(false); }}>
        {loading ? <LoadingState /> : error ? <ConnectionState message={error} retry={() => void load()} /> : page === 'Overview' ?
          <Overview data={data} totalUnits={totalUnits} retailValue={retailValue} activeAlerts={activeAlerts.length}
            openForm={setForm} go={changePage} trendAmounts={trendAmounts} expirySegments={expirySegments}
            trendDays={trendDays} setTrendDays={(d) => { setTrendDays(d); void loadTrend(d); }} /> :
          page === 'Activity' ?
          <ActivityPage data={data} search={search} onRefresh={() => void load()} /> :
          page === 'Traceability' ?
          <TraceabilityPage notify={notify} onRefresh={() => void load()} onNavigateToNotice={(id) => { setSafetyNoticeTarget(id); changePage('SafetyNotices'); }} /> :
          page === 'CustomerDetail' ?
          (customerDetail ? <CustomerDetailPage customerId={customerDetail.id} customerName={customerDetail.name} goBack={() => changePage('Sales')} /> : null) :
          page === 'Reports' ?
          <ReportsPage data={data} search={search} /> :
          page === 'Alerts' ?
          <AlertsPage notifications={notifications} search={search} error={notifError} onRetry={load} onMarkRead={markNotificationRead} onSnooze={snoozeNotification} onResolve={resolveNotification} onMarkAllRead={markAllNotificationsRead} onRefresh={refreshNotifications} /> :
          page === 'ActionCentre' ?
          <ActionCentrePage search={search} notify={notify} onRefresh={load} prefillPurchase={p => { setPrefillPurchase(p); setForm('purchase'); }} /> :
          page === 'SafetyNotices' ?
          <SafetyNoticesPage data={data} search={search} notify={notify} onRefresh={load} initialNoticeId={safetyNoticeTarget} /> :
          <DataPage page={page} data={data} search={search} openForm={mode => { setEditRow(null); setForm(mode); }} refreshAlerts={() => void refreshAlerts()} resolveAlert={resolveAlert}
            editMaster={editMaster} deleteMaster={deleteMaster} openCustomerDetail={openCustomerDetail}
            setPrefillPurchase={(p) => { setPrefillPurchase(p); setForm('purchase'); }}
            onOpenPayment={(kind, row) => setPaymentRow({ kind, row })}
            onOpenInvoice={(saleId) => setInvoiceSaleId(saleId)} />}
      </main>
    </div>

    {paymentRow && <PaymentModal kind={paymentRow.kind} row={paymentRow.row} onClose={() => setPaymentRow(null)} onSuccess={async msg => {
      setPaymentRow(null); await load(); notify(msg);
    }} />}
    {invoiceSaleId && <GstInvoiceModal saleId={invoiceSaleId} onClose={() => setInvoiceSaleId(null)} />}
    {form && <ActionForm mode={form} data={data} editRow={editRow} prefill={prefillPurchase} onClose={() => { setForm(''); setEditRow(null); setPrefillPurchase(null); }} onSuccess={async message => {
      setForm(''); setEditRow(null); setPrefillPurchase(null); await load(); notify(message);
    }} />}
    {toast && <div className={`toast ${toast.kind}`} role="status">{toast.kind === 'success' ? <Check size={17} /> : <AlertTriangle size={17} />}{toast.message}</div>}
  </div>;
}

function LoadingState() {
  return <div className="state-card"><span className="loader" /><h2>Loading inventory</h2><p>Retrieving the latest pharmacy records.</p></div>;
}

function ConnectionState({ message, retry }: { message: string; retry: () => void }) {
  return <div className="state-card error-state"><AlertTriangle size={28} /><h2>Unable to load the workspace</h2><p>{message}</p><button className="primary-button" onClick={retry}><RefreshCw size={16} />Try again</button></div>;
}

function Overview({ data, totalUnits, retailValue, activeAlerts, openForm, go, trendAmounts, expirySegments, trendDays, setTrendDays }: {
  data: Dataset; totalUnits: number; retailValue: number; activeAlerts: number;
  openForm: (mode: FormMode) => void; go: (page: Page) => void;
  trendAmounts: number[]; expirySegments: { label: string; value: number; color: string }[];
  trendDays: number; setTrendDays: (d: number) => void;
}) {
  const recentSales = data.sales.slice(0, 5);
  const expiryWatch = [...data.expired, ...data.nearExpiry].slice(0, 5);
  // Simple sparkline data: last 7 days of batch stock counts (simulated from data)
  const stockTrend = trendAmounts.length ? trendAmounts : [0];
  return <>
    <section className="page-heading overview-heading"><div><span className="eyebrow">Inventory overview</span><h1>Good stock starts with clear visibility.</h1><p>Monitor quantities, expiry exposure and the movement of every batch from one workspace.</p></div>
      <button className="secondary-button" onClick={() => openForm('purchase')}><PackagePlus size={17} />Receive stock</button>
    </section>

    <section className="metrics-grid">
      <Metric label="Units on hand" value={totalUnits.toLocaleString('en-IN')} detail={`${data.batches.length} tracked batches`} icon={<Boxes size={20} />} sparkData={stockTrend} sparkColor="#38a373" />
      <Metric label="Inventory value" value={money(retailValue)} detail="At current selling price" icon={<Store size={20} />} sparkData={stockTrend.map(v => v * (retailValue / (totalUnits || 1)))} sparkColor="#245b49" />
      <Metric label="Expiry attention" value={String(data.nearExpiry.length + data.expired.length)} detail={`${data.expired.length} already expired`} icon={<Clock3 size={20} />} tone="amber" sparkData={[data.expired.length, data.nearExpiry.length]} sparkColor="#b77119" />
      <Metric label="Low-stock items" value={String(data.lowStock.length)} detail="Below reorder level" icon={<AlertTriangle size={20} />} tone={data.lowStock.length ? 'red' : 'green'} sparkData={[data.lowStock.length, data.medicines.length - data.lowStock.length]} sparkColor={data.lowStock.length ? '#ae463d' : '#38a373'} />
    </section>

    <section className="overview-grid overview-grid-3">
      <div className="panel">
        <div className="panel-head"><div><h2>Sales trend</h2><p>Revenue over time</p></div>
          <div className="toggle-group">
            <button className={trendDays === 7 ? 'active' : ''} onClick={() => setTrendDays(7)}>7 days</button>
            <button className={trendDays === 30 ? 'active' : ''} onClick={() => setTrendDays(30)}>30 days</button>
          </div>
        </div>
        <div className="chart-body"><SalesTrendChart data={data.salesTrend} /></div>
      </div>

      <div className="panel"><PanelHead title="Expiry watchlist" detail={`${activeAlerts} active alert${activeAlerts === 1 ? '' : 's'}`} action="View all" onClick={() => go('Expiry')} />
        <div className="compact-list">{expiryWatch.length ? expiryWatch.map((batch, index) => <button key={`${stringValue(batch, 'BATCH_ID')}-${index}`} onClick={() => go('Expiry')}>
          <span className="list-icon"><Pill size={18} /></span><span><strong>{stringValue(batch, 'MEDICINE_NAME')}</strong><small>{stringValue(batch, 'BATCH_NUMBER')} · {numberValue(batch, 'QUANTITY_AVAILABLE')} units</small></span>
          <StockState expiry={value(batch, 'EXPIRY_DATE')} quantity={value(batch, 'QUANTITY_AVAILABLE')} /><ChevronRight size={17} />
        </button>) : <EmptyInline label="No batches need expiry attention." />}</div>
      </div>

      <div className="panel"><PanelHead title="Expiry breakdown" detail="Stock by expiry range" action="Reports" onClick={() => go('Reports')} />
        <div className="chart-body donut-body"><DonutChart segments={expirySegments} /></div>
      </div>
    </section>

    <section className="overview-grid">
      <div className="panel"><PanelHead title="Recent sales" detail="Latest fulfilled items" action="View ledger" onClick={() => go('Sales')} />
        <div className="compact-list">{recentSales.length ? recentSales.map((sale, index) => <button key={`${stringValue(sale, 'SALE_ID')}-${index}`} onClick={() => go('Sales')}>
          <span className="list-icon green"><ShoppingBag size={18} /></span><span><strong>{stringValue(sale, 'MEDICINE_NAME')}</strong><small>{stringValue(sale, 'CUSTOMER_NAME')} · {numberValue(sale, 'QUANTITY')} units</small></span>
          <b className="list-amount">{money(value(sale, 'SUBTOTAL'))}</b><ChevronRight size={17} />
        </button>) : <EmptyInline label="No sales have been recorded." />}</div>
      </div>

      <div className="panel"><PanelHead title="Low stock alerts" detail="Items below reorder level" action="Reports" onClick={() => go('Reports')} />
        <div className="compact-list">{data.lowStock.length ? data.lowStock.slice(0, 5).map((item, i) => <button key={i} onClick={() => go('Reports')}>
          <span className="list-icon" style={{ color: '#a2473f', background: '#fff7f6' }}><AlertTriangle size={18} /></span>
          <span><strong>{stringValue(item, 'MEDICINE_NAME')}</strong><small>{numberValue(item, 'TOTAL_STOCK')} units (reorder at {numberValue(item, 'REORDER_LEVEL')})</small></span>
          <span className="status-pill danger"><i />Low</span><ChevronRight size={17} />
        </button>) : <EmptyInline label="All items are well stocked." />}</div>
      </div>
    </section>
  </>;
}

function Metric({ label, value: displayValue, detail, icon, tone = '', sparkData = [], sparkColor = '#38a373' }: { label: string; value: string; detail: string; icon: ReactNode; tone?: string; sparkData?: number[]; sparkColor?: string }) {
  return <article className={`metric-card ${tone}`}><div className="metric-top"><span>{label}</span><i>{icon}</i></div><strong>{displayValue}</strong>
    <div className="metric-bottom"><small>{detail}</small>{sparkData.length >= 2 && <Sparkline data={sparkData} color={sparkColor} />}</div>
  </article>;
}
function PanelHead({ title, detail, action, onClick }: { title: string; detail: string; action: string; onClick: () => void }) {
  return <div className="panel-head"><div><h2>{title}</h2><p>{detail}</p></div><button onClick={onClick}>{action}<ArrowRight size={15} /></button></div>;
}
function EmptyInline({ label }: { label: string }) { return <div className="empty-inline"><ClipboardList size={22} /><span>{label}</span></div>; }

/* ---- PHASE 2 & 3: Reports Page (Supplier, Customer, Profit & Exceptions) ---- */
type ReportTab = 'supplier' | 'customer' | 'profit' | 'exceptions';

function ReportsPage({ data, search }: { data: Dataset; search: string }) {
  const [tab, setTab] = useState<ReportTab>('supplier');

  // Shared Filters
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [storeFilter, setStoreFilter] = useState('ALL');

  // Supplier Tab State
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [supplierReport, setSupplierReport] = useState<Row[]>([]);
  const [supplierLoading, setSupplierLoading] = useState(false);
  const [drillDown, setDrillDown] = useState<{ supplierId: number; supplierName: string; storeId: number; storeName: string } | null>(null);
  const [drillData, setDrillData] = useState<Row[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);

  // Customer Tab State
  const [customerReport, setCustomerReport] = useState<Row[]>([]);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerDrillDown, setCustomerDrillDown] = useState<{ customerId: number; customerName: string; storeId: number; storeName: string } | null>(null);
  const [customerDrillData, setCustomerDrillData] = useState<Row[]>([]);
  const [customerDrillLoading, setCustomerDrillLoading] = useState(false);

  // Profit Tab State
  const [profitReport, setProfitReport] = useState<Row[]>([]);
  const [profitLoading, setProfitLoading] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  // 1. Supplier Report Loader
  const loadSupplierReport = useCallback(async () => {
    try {
      setSupplierLoading(true);
      const params = new URLSearchParams();
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (storeFilter !== 'ALL') params.set('storeId', storeFilter);
      if (supplierFilter !== 'ALL') params.set('supplierId', supplierFilter);
      const res = await api<Row[]>(`/reports/supplier-to-shop?${params.toString()}`);
      setSupplierReport(res);
    } catch {
      setSupplierReport([]);
    } finally {
      setSupplierLoading(false);
    }
  }, [startDate, endDate, storeFilter, supplierFilter]);

  // 2. Customer Report Loader
  const loadCustomerReport = useCallback(async () => {
    try {
      setCustomerLoading(true);
      const params = new URLSearchParams();
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (storeFilter !== 'ALL') params.set('storeId', storeFilter);
      const res = await api<Row[]>(`/reports/customer-to-shop?${params.toString()}`);
      setCustomerReport(res);
    } catch {
      setCustomerReport([]);
    } finally {
      setCustomerLoading(false);
    }
  }, [startDate, endDate, storeFilter]);

  // 3. Profit Report Loader
  const loadProfitReport = useCallback(async () => {
    try {
      setProfitLoading(true);
      const params = new URLSearchParams();
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (storeFilter !== 'ALL') params.set('storeId', storeFilter);
      const res = await api<Row[]>(`/reports/profit?${params.toString()}`);
      setProfitReport(res);
    } catch {
      setProfitReport([]);
    } finally {
      setProfitLoading(false);
    }
  }, [startDate, endDate, storeFilter]);

  useEffect(() => {
    if (tab === 'supplier') void loadSupplierReport();
    else if (tab === 'customer') void loadCustomerReport();
    else if (tab === 'profit') void loadProfitReport();
  }, [tab, loadSupplierReport, loadCustomerReport, loadProfitReport]);

  // Supplier Drill-down
  const openDrillDown = async (row: Row) => {
    const sId = numberValue(row, 'SUPPLIER_ID');
    const sName = stringValue(row, 'SUPPLIER_NAME');
    const stId = numberValue(row, 'STORE_ID');
    const stName = stringValue(row, 'STORE_NAME');
    setDrillDown({ supplierId: sId, supplierName: sName, storeId: stId, storeName: stName });
    setDrillLoading(true);
    try {
      const params = new URLSearchParams();
      if (stId) params.set('storeId', String(stId));
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      const res = await api<Row[]>(`/reports/supplier-purchases/${sId}?${params.toString()}`);
      setDrillData(res);
    } catch {
      setDrillData([]);
    } finally {
      setDrillLoading(false);
    }
  };

  // Customer Drill-down
  const openCustomerDrillDown = async (row: Row) => {
    const cId = numberValue(row, 'CUSTOMER_ID');
    const cName = stringValue(row, 'CUSTOMER_NAME');
    const stId = numberValue(row, 'STORE_ID');
    const stName = stringValue(row, 'STORE_NAME');
    setCustomerDrillDown({ customerId: cId, customerName: cName, storeId: stId, storeName: stName });
    setCustomerDrillLoading(true);
    try {
      const params = new URLSearchParams();
      if (stId) params.set('storeId', String(stId));
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      const res = await api<Row[]>(`/reports/customer-sales/${cId || 0}?${params.toString()}`);
      setCustomerDrillData(res);
    } catch {
      setCustomerDrillData([]);
    } finally {
      setCustomerDrillLoading(false);
    }
  };

  // CSV Exports
  const exportSupplierCSV = () => {
    const headers = ['Supplier', 'Contact Person', 'Phone', 'Email', 'Store', 'Total Purchases', 'Total Units Supplied', 'Total Amount Billed (INR)', 'Amount Paid (INR)', 'Outstanding Balance (INR)', 'Last Delivery Date'];
    const csvRows = [headers.join(',')];
    supplierReport.forEach(r => {
      const rowData = [
        `"${stringValue(r, 'SUPPLIER_NAME').replace(/"/g, '""')}"`,
        `"${stringValue(r, 'CONTACT_PERSON').replace(/"/g, '""')}"`,
        `"${stringValue(r, 'SUPPLIER_PHONE')}"`,
        `"${stringValue(r, 'SUPPLIER_EMAIL')}"`,
        `"${stringValue(r, 'STORE_NAME').replace(/"/g, '""')}"`,
        numberValue(r, 'TOTAL_PURCHASES'),
        numberValue(r, 'TOTAL_QUANTITY'),
        numberValue(r, 'TOTAL_BILLED').toFixed(2),
        numberValue(r, 'AMOUNT_PAID').toFixed(2),
        numberValue(r, 'OUTSTANDING_BALANCE').toFixed(2),
        `"${stringValue(r, 'LAST_DELIVERY_DATE') || ''}"`
      ];
      csvRows.push(rowData.join(','));
    });
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `supplier_to_shop_report_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportCustomerCSV = () => {
    const headers = ['Customer', 'Phone', 'Email', 'Store', 'Total Sales', 'Total Units Purchased', 'Total Amount Billed (INR)', 'Amount Received (INR)', 'Outstanding Credit (INR)', 'Last Purchase Date'];
    const csvRows = [headers.join(',')];
    customerReport.forEach(r => {
      const rowData = [
        `"${stringValue(r, 'CUSTOMER_NAME').replace(/"/g, '""')}"`,
        `"${stringValue(r, 'CUSTOMER_PHONE')}"`,
        `"${stringValue(r, 'CUSTOMER_EMAIL')}"`,
        `"${stringValue(r, 'STORE_NAME').replace(/"/g, '""')}"`,
        numberValue(r, 'TOTAL_SALES'),
        numberValue(r, 'TOTAL_QUANTITY'),
        numberValue(r, 'TOTAL_BILLED').toFixed(2),
        numberValue(r, 'AMOUNT_RECEIVED').toFixed(2),
        numberValue(r, 'OUTSTANDING_CREDIT').toFixed(2),
        `"${stringValue(r, 'LAST_PURCHASE_DATE') || ''}"`
      ];
      csvRows.push(rowData.join(','));
    });
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `shop_to_customer_report_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportProfitCSV = () => {
    const headers = ['Medicine', 'Generic Name', 'Category', 'Store', 'Units Sold', 'Total Revenue (INR)', 'Total Cost (INR)', 'Net Profit (INR)', 'Profit Margin (%)', 'Avg Selling Price (INR)', 'Avg Cost Price (INR)'];
    const csvRows = [headers.join(',')];
    profitReport.forEach(r => {
      const rowData = [
        `"${stringValue(r, 'MEDICINE_NAME').replace(/"/g, '""')}"`,
        `"${stringValue(r, 'GENERIC_NAME').replace(/"/g, '""')}"`,
        `"${stringValue(r, 'CATEGORY_NAME').replace(/"/g, '""')}"`,
        `"${stringValue(r, 'STORE_NAME').replace(/"/g, '""')}"`,
        numberValue(r, 'UNITS_SOLD'),
        numberValue(r, 'TOTAL_REVENUE').toFixed(2),
        numberValue(r, 'TOTAL_COST').toFixed(2),
        numberValue(r, 'NET_PROFIT').toFixed(2),
        `${numberValue(r, 'PROFIT_MARGIN_PCT').toFixed(1)}%`,
        numberValue(r, 'AVG_SELLING_PRICE').toFixed(2),
        numberValue(r, 'AVG_COST_PRICE').toFixed(2)
      ];
      csvRows.push(rowData.join(','));
    });
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `profit_analysis_report_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const query = search.trim().toLowerCase();

  const filteredSuppliers = query
    ? supplierReport.filter(r =>
        stringValue(r, 'SUPPLIER_NAME').toLowerCase().includes(query) ||
        stringValue(r, 'STORE_NAME').toLowerCase().includes(query) ||
        stringValue(r, 'CONTACT_PERSON').toLowerCase().includes(query)
      )
    : supplierReport;

  const filteredCustomers = query
    ? customerReport.filter(r =>
        stringValue(r, 'CUSTOMER_NAME').toLowerCase().includes(query) ||
        stringValue(r, 'STORE_NAME').toLowerCase().includes(query) ||
        stringValue(r, 'CUSTOMER_PHONE').toLowerCase().includes(query)
      )
    : customerReport;

  const filteredProfits = profitReport.filter(r => {
    if (categoryFilter !== 'ALL' && stringValue(r, 'CATEGORY_NAME') !== categoryFilter) return false;
    if (query) {
      return (
        stringValue(r, 'MEDICINE_NAME').toLowerCase().includes(query) ||
        stringValue(r, 'GENERIC_NAME').toLowerCase().includes(query) ||
        stringValue(r, 'CATEGORY_NAME').toLowerCase().includes(query) ||
        stringValue(r, 'STORE_NAME').toLowerCase().includes(query)
      );
    }
    return true;
  });

  const profitTotals = useMemo(() => {
    return filteredProfits.reduce<{ revenue: number; cost: number; profit: number; units: number }>((acc, r) => ({
      revenue: acc.revenue + numberValue(r, 'TOTAL_REVENUE'),
      cost: acc.cost + numberValue(r, 'TOTAL_COST'),
      profit: acc.profit + numberValue(r, 'NET_PROFIT'),
      units: acc.units + numberValue(r, 'UNITS_SOLD')
    }), { revenue: 0, cost: 0, profit: 0, units: 0 });
  }, [filteredProfits]);

  const customerTotals = useMemo(() => {
    return filteredCustomers.reduce<{ billed: number; received: number; credit: number; sales: number; units: number }>((acc, r) => ({
      billed: acc.billed + numberValue(r, 'TOTAL_BILLED'),
      received: acc.received + numberValue(r, 'AMOUNT_RECEIVED'),
      credit: acc.credit + numberValue(r, 'OUTSTANDING_CREDIT'),
      sales: acc.sales + numberValue(r, 'TOTAL_SALES'),
      units: acc.units + numberValue(r, 'TOTAL_QUANTITY')
    }), { billed: 0, received: 0, credit: 0, sales: 0, units: 0 });
  }, [filteredCustomers]);

  const reportRows = [
    ...data.lowStock.map(item => ['Low stock', stringValue(item, 'MEDICINE_NAME'), `${numberValue(item, 'TOTAL_STOCK')} units`, `Reorder at ${numberValue(item, 'REORDER_LEVEL')}`, <span className="status-pill danger"><i />Action needed</span>]),
    ...data.expired.map(item => ['Expired stock', stringValue(item, 'MEDICINE_NAME'), stringValue(item, 'BATCH_NUMBER'), formatDate(value(item, 'EXPIRY_DATE')), <span className="status-pill danger"><i />Blocked</span>]),
    ...data.nearExpiry.map(item => ['Near expiry', stringValue(item, 'MEDICINE_NAME'), stringValue(item, 'BATCH_NUMBER'), formatDate(value(item, 'EXPIRY_DATE')), <span className="status-pill warning"><i />Monitor</span>])
  ];
  const filteredExceptions = query ? reportRows.filter(row => row.some(cell => typeof cell !== 'object' && String(cell).toLowerCase().includes(query))) : reportRows;

  return <>
    <div className="print-only">
      <h1 style={{ margin: 0, fontSize: 20 }}>
        {tab === 'supplier' && 'MedLedger — Supplier to Shop Report'}
        {tab === 'customer' && 'MedLedger — Shop to Customer Report'}
        {tab === 'profit' && 'MedLedger — Profit Analysis & Margins Report'}
        {tab === 'exceptions' && 'MedLedger — Operational Exceptions Report'}
      </h1>
      <p style={{ margin: '4px 0 0', fontSize: 11, color: '#555' }}>
        Generated on {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
        {startDate && endDate ? ` | Period: ${startDate} to ${endDate}` : ''}
      </p>
    </div>

    <section className="page-heading">
      <div>
        <span className="eyebrow">Reports & Analytics</span>
        <h1>Reports</h1>
        <p>Comprehensive procurement audits, customer sales statements, profit margins, and stock exceptions.</p>
      </div>
      {tab !== 'exceptions' && (
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            className="secondary-button"
            onClick={tab === 'supplier' ? exportSupplierCSV : tab === 'customer' ? exportCustomerCSV : exportProfitCSV}
            title="Download CSV"
          >
            <Download size={16} />Export CSV
          </button>
          <button className="secondary-button" onClick={() => window.print()} title="Print report">
            <Printer size={16} />Print report
          </button>
        </div>
      )}
    </section>

    <div className="tab-bar">
      <button className={tab === 'supplier' ? 'active' : ''} onClick={() => setTab('supplier')}>
        <Truck size={15} /> Supplier to Shop
      </button>
      <button className={tab === 'customer' ? 'active' : ''} onClick={() => setTab('customer')}>
        <User size={15} /> Shop to Customer
      </button>
      <button className={tab === 'profit' ? 'active' : ''} onClick={() => setTab('profit')}>
        <TrendingUp size={15} /> Profit Analysis
      </button>
      <button className={tab === 'exceptions' ? 'active' : ''} onClick={() => setTab('exceptions')}>
        <FileBarChart size={15} /> Operational Exceptions
      </button>
    </div>

    {/* TAB 1: Supplier to Shop */}
    {tab === 'supplier' && <>
      <div className="filter-bar">
        <label className="filter-item">
          <span>From:</span>
          <input
            type="date"
            className="filter-select"
            value={startDate}
            onChange={e => setStartDate(e.target.value)}
          />
        </label>
        <label className="filter-item">
          <span>To:</span>
          <input
            type="date"
            className="filter-select"
            value={endDate}
            onChange={e => setEndDate(e.target.value)}
          />
        </label>
        <label className="filter-item">
          <span>Store:</span>
          <select className="filter-select" value={storeFilter} onChange={e => setStoreFilter(e.target.value)}>
            <option value="ALL">All Stores</option>
            {data.stores.map(st => (
              <option key={stringValue(st, 'STORE_ID')} value={stringValue(st, 'STORE_ID')}>
                {stringValue(st, 'STORE_NAME')}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-item">
          <span>Supplier:</span>
          <select className="filter-select" value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)}>
            <option value="ALL">All Suppliers</option>
            {data.suppliers.map(sp => (
              <option key={stringValue(sp, 'SUPPLIER_ID')} value={stringValue(sp, 'SUPPLIER_ID')}>
                {stringValue(sp, 'SUPPLIER_NAME')}
              </option>
            ))}
          </select>
        </label>
        {(startDate || endDate || storeFilter !== 'ALL' || supplierFilter !== 'ALL') && (
          <button
            className="table-action"
            style={{ padding: '8px 12px' }}
            onClick={() => { setStartDate(''); setEndDate(''); setStoreFilter('ALL'); setSupplierFilter('ALL'); }}
          >
            Clear filters
          </button>
        )}
      </div>

      <section className="table-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Contact</th>
                <th>Store</th>
                <th>Purchases</th>
                <th>Quantity</th>
                <th>Billed</th>
                <th>Paid</th>
                <th>Balance</th>
                <th>Last Delivery</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {supplierLoading ? (
                <tr><td className="empty-cell" colSpan={10}>Loading report data…</td></tr>
              ) : filteredSuppliers.length ? (
                filteredSuppliers.map((row, i) => {
                  const bal = numberValue(row, 'OUTSTANDING_BALANCE');
                  return (
                    <tr key={i}>
                      <td><strong>{stringValue(row, 'SUPPLIER_NAME')}</strong></td>
                      <td>{stringValue(row, 'CONTACT_PERSON') || '—'}<br /><small style={{ color: 'var(--muted)' }}>{formatPhone(stringValue(row, 'SUPPLIER_PHONE')) || stringValue(row, 'SUPPLIER_EMAIL') || '—'}</small></td>
                      <td>{stringValue(row, 'STORE_NAME')}</td>
                      <td>{numberValue(row, 'TOTAL_PURCHASES')} receipt(s)</td>
                      <td>{numberValue(row, 'TOTAL_QUANTITY').toLocaleString('en-IN')} units</td>
                      <td>{money(value(row, 'TOTAL_BILLED'))}</td>
                      <td><span style={{ color: '#24664d', fontWeight: 600 }}>{money(value(row, 'AMOUNT_PAID'))}</span></td>
                      <td><span style={{ color: bal > 0 ? '#ae463d' : 'inherit', fontWeight: bal > 0 ? 700 : 400 }}>{money(bal)}</span></td>
                      <td>{formatDate(value(row, 'LAST_DELIVERY_DATE'))}</td>
                      <td><button className="table-action" onClick={() => openDrillDown(row)}>Drill-down</button></td>
                    </tr>
                  );
                })
              ) : (
                <tr><td className="empty-cell" colSpan={10}>No supplier data for the selected criteria.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span>{filteredSuppliers.length} supplier statement{filteredSuppliers.length === 1 ? '' : 's'}</span>
          <span>Aggregated from v_supplier_report</span>
        </div>
      </section>
    </>}

    {/* TAB 2: Shop to Customer */}
    {tab === 'customer' && <>
      <div className="filter-bar">
        <label className="filter-item">
          <span>From:</span>
          <input
            type="date"
            className="filter-select"
            value={startDate}
            onChange={e => setStartDate(e.target.value)}
          />
        </label>
        <label className="filter-item">
          <span>To:</span>
          <input
            type="date"
            className="filter-select"
            value={endDate}
            onChange={e => setEndDate(e.target.value)}
          />
        </label>
        <label className="filter-item">
          <span>Store:</span>
          <select className="filter-select" value={storeFilter} onChange={e => setStoreFilter(e.target.value)}>
            <option value="ALL">All Stores</option>
            {data.stores.map(st => (
              <option key={stringValue(st, 'STORE_ID')} value={stringValue(st, 'STORE_ID')}>
                {stringValue(st, 'STORE_NAME')}
              </option>
            ))}
          </select>
        </label>
        {(startDate || endDate || storeFilter !== 'ALL') && (
          <button
            className="table-action"
            style={{ padding: '8px 12px' }}
            onClick={() => { setStartDate(''); setEndDate(''); setStoreFilter('ALL'); }}
          >
            Clear filters
          </button>
        )}
      </div>

      <section className="table-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Contact</th>
                <th>Store</th>
                <th>Sales Count</th>
                <th>Units Purchased</th>
                <th>Total Billed</th>
                <th>Amount Received</th>
                <th>Outstanding Credit</th>
                <th>Last Purchase</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {customerLoading ? (
                <tr><td className="empty-cell" colSpan={10}>Loading customer report…</td></tr>
              ) : filteredCustomers.length ? (
                filteredCustomers.map((row, i) => {
                  const credit = numberValue(row, 'OUTSTANDING_CREDIT');
                  return (
                    <tr key={i}>
                      <td><strong>{stringValue(row, 'CUSTOMER_NAME')}</strong></td>
                      <td>{formatPhone(stringValue(row, 'CUSTOMER_PHONE')) || '—'}<br /><small style={{ color: 'var(--muted)' }}>{stringValue(row, 'CUSTOMER_EMAIL') || ''}</small></td>
                      <td>{stringValue(row, 'STORE_NAME')}</td>
                      <td>{numberValue(row, 'TOTAL_SALES')} sale(s)</td>
                      <td>{numberValue(row, 'TOTAL_QUANTITY').toLocaleString('en-IN')} units</td>
                      <td>{money(value(row, 'TOTAL_BILLED'))}</td>
                      <td><span style={{ color: '#24664d', fontWeight: 600 }}>{money(value(row, 'AMOUNT_RECEIVED'))}</span></td>
                      <td><span style={{ color: credit > 0 ? '#ae463d' : 'inherit', fontWeight: credit > 0 ? 700 : 400 }}>{money(credit)}</span></td>
                      <td>{formatDate(value(row, 'LAST_PURCHASE_DATE'))}</td>
                      <td><button className="table-action" onClick={() => openCustomerDrillDown(row)}>Drill-down</button></td>
                    </tr>
                  );
                })
              ) : (
                <tr><td className="empty-cell" colSpan={10}>No customer records found for the selected criteria.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span>{filteredCustomers.length} customer statement{filteredCustomers.length === 1 ? '' : 's'} · Billed: {money(customerTotals.billed)} · Recv: {money(customerTotals.received)} · Credit: <strong style={{ color: customerTotals.credit > 0 ? '#ae463d' : 'inherit' }}>{money(customerTotals.credit)}</strong></span>
          <span>Aggregated from v_customer_report</span>
        </div>
      </section>
    </>}

    {/* TAB 3: Profit Analysis */}
    {tab === 'profit' && <>
      <div className="filter-bar">
        <label className="filter-item">
          <span>From:</span>
          <input
            type="date"
            className="filter-select"
            value={startDate}
            onChange={e => setStartDate(e.target.value)}
          />
        </label>
        <label className="filter-item">
          <span>To:</span>
          <input
            type="date"
            className="filter-select"
            value={endDate}
            onChange={e => setEndDate(e.target.value)}
          />
        </label>
        <label className="filter-item">
          <span>Store:</span>
          <select className="filter-select" value={storeFilter} onChange={e => setStoreFilter(e.target.value)}>
            <option value="ALL">All Stores</option>
            {data.stores.map(st => (
              <option key={stringValue(st, 'STORE_ID')} value={stringValue(st, 'STORE_ID')}>
                {stringValue(st, 'STORE_NAME')}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-item">
          <span>Category:</span>
          <select className="filter-select" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
            <option value="ALL">All Categories</option>
            {data.categories.map(cat => (
              <option key={stringValue(cat, 'CATEGORY_ID')} value={stringValue(cat, 'CATEGORY_NAME')}>
                {stringValue(cat, 'CATEGORY_NAME')}
              </option>
            ))}
          </select>
        </label>
        {(startDate || endDate || storeFilter !== 'ALL' || categoryFilter !== 'ALL') && (
          <button
            className="table-action"
            style={{ padding: '8px 12px' }}
            onClick={() => { setStartDate(''); setEndDate(''); setStoreFilter('ALL'); setCategoryFilter('ALL'); }}
          >
            Clear filters
          </button>
        )}
      </div>

      <section className="table-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Category</th>
                <th>Store</th>
                <th>Units Sold</th>
                <th>Revenue</th>
                <th>Batch Cost</th>
                <th>Gross Profit</th>
                <th>Margin</th>
                <th>Pricing Details</th>
              </tr>
            </thead>
            <tbody>
              {profitLoading ? (
                <tr><td className="empty-cell" colSpan={9}>Loading profit margins…</td></tr>
              ) : filteredProfits.length ? (
                filteredProfits.map((row, i) => {
                  const profit = numberValue(row, 'NET_PROFIT');
                  const margin = numberValue(row, 'PROFIT_MARGIN_PCT');
                  const isPositive = profit >= 0;
                  return (
                    <tr key={i}>
                      <td>
                        <strong>{stringValue(row, 'MEDICINE_NAME')}</strong>
                        <br />
                        <small style={{ color: 'var(--muted)' }}>{stringValue(row, 'GENERIC_NAME')}</small>
                      </td>
                      <td><span className="status-pill neutral">{stringValue(row, 'CATEGORY_NAME')}</span></td>
                      <td>{stringValue(row, 'STORE_NAME')}</td>
                      <td>{numberValue(row, 'UNITS_SOLD').toLocaleString('en-IN')} units</td>
                      <td>{money(value(row, 'TOTAL_REVENUE'))}</td>
                      <td>{money(value(row, 'TOTAL_COST'))}</td>
                      <td>
                        <strong style={{ color: isPositive ? '#24664d' : '#ae463d' }}>
                          {money(profit)}
                        </strong>
                      </td>
                      <td>
                        <span style={{ fontWeight: 600, color: margin >= 30 ? '#24664d' : margin > 0 ? '#b58105' : '#ae463d' }}>
                          {margin.toFixed(1)}%
                        </span>
                      </td>
                      <td>
                        <small style={{ color: 'var(--muted)' }}>
                          Sell: {money(value(row, 'AVG_SELLING_PRICE'))} · Cost: {money(value(row, 'AVG_COST_PRICE'))}
                        </small>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr><td className="empty-cell" colSpan={9}>No sales profitability data for the selected criteria.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span>
            {filteredProfits.length} product statement{filteredProfits.length === 1 ? '' : 's'} · Total Revenue: {money(profitTotals.revenue)} · Total Cost: {money(profitTotals.cost)} · Total Profit: <strong style={{ color: '#24664d' }}>{money(profitTotals.profit)}</strong> {profitTotals.revenue > 0 ? `(${((profitTotals.profit / profitTotals.revenue) * 100).toFixed(1)}% overall)` : ''}
          </span>
          <span>Aggregated from v_profit_report (batch cost linked via purchase_item)</span>
        </div>
      </section>
    </>}

    {/* TAB 4: Operational Exceptions (Original Reports Tab Content Preserved) */}
    {tab === 'exceptions' && (
      <section className="table-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Report</th>
                <th>Medicine</th>
                <th>Reference</th>
                <th>Detail</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredExceptions.length ? (
                filteredExceptions.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}
                  </tr>
                ))
              ) : (
                <tr><td className="empty-cell" colSpan={5}>{query ? 'No records match your search.' : 'No records to display.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span>{filteredExceptions.length} exception record{filteredExceptions.length === 1 ? '' : 's'}</span>
          <span>Live inventory exceptions</span>
        </div>
      </section>
    )}

    {/* Supplier Purchases Drill-down Modal */}
    {drillDown && (
      <Modal
        title={`Purchases from ${drillDown.supplierName}`}
        eyebrow={`Store: ${drillDown.storeName}`}
        onClose={() => setDrillDown(null)}
      >
        <div style={{ padding: '0 24px 20px', maxHeight: '60vh', overflowY: 'auto' }}>
          {drillLoading ? (
            <p>Loading purchase records…</p>
          ) : drillData.length ? (
            <table style={{ width: '100%', marginTop: 12 }}>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th>Medicine</th>
                  <th>Batch</th>
                  <th>Quantity</th>
                  <th>Unit Price</th>
                  <th>Subtotal</th>
                  <th>Invoice Total</th>
                  <th>Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {drillData.map((d, i) => (
                  <tr key={i}>
                    <td><strong>{stringValue(d, 'INVOICE_NUMBER')}</strong></td>
                    <td>{formatDate(value(d, 'PURCHASE_DATE'))}</td>
                    <td>{stringValue(d, 'MEDICINE_NAME')}</td>
                    <td>{stringValue(d, 'BATCH_NUMBER')}</td>
                    <td>{numberValue(d, 'QUANTITY')}</td>
                    <td>{money(value(d, 'UNIT_PRICE'))}</td>
                    <td>{money(value(d, 'SUBTOTAL'))}</td>
                    <td>{money(value(d, 'INVOICE_TOTAL'))}</td>
                    <td style={{ color: numberValue(d, 'OUTSTANDING_AMOUNT') > 0 ? '#ae463d' : 'inherit' }}>
                      {money(value(d, 'OUTSTANDING_AMOUNT'))}
                    </td>
                    <td><PaymentBadge status={stringValue(d, 'PAYMENT_STATUS')} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p style={{ color: 'var(--muted)', padding: '20px 0', textAlign: 'center' }}>No purchase receipts found for this supplier.</p>
          )}
        </div>
      </Modal>
    )}

    {/* Customer Sales Drill-down Modal */}
    {customerDrillDown && (
      <Modal
        title={`Sales to ${customerDrillDown.customerName}`}
        eyebrow={`Store: ${customerDrillDown.storeName}`}
        onClose={() => setCustomerDrillDown(null)}
      >
        <div style={{ padding: '0 24px 20px', maxHeight: '60vh', overflowY: 'auto' }}>
          {customerDrillLoading ? (
            <p>Loading sale records…</p>
          ) : customerDrillData.length ? (
            <table style={{ width: '100%', marginTop: 12 }}>
              <thead>
                <tr>
                  <th>Sale ID</th>
                  <th>Date</th>
                  <th>Medicine</th>
                  <th>Batch</th>
                  <th>Quantity</th>
                  <th>Unit Price</th>
                  <th>Subtotal</th>
                  <th>Sale Total</th>
                  <th>Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {customerDrillData.map((d, i) => (
                  <tr key={i}>
                    <td><strong>#{stringValue(d, 'SALE_ID')}</strong></td>
                    <td>{formatDate(value(d, 'SALE_DATE'))}</td>
                    <td>{stringValue(d, 'MEDICINE_NAME')}</td>
                    <td>{stringValue(d, 'BATCH_NUMBER')}</td>
                    <td>{numberValue(d, 'QUANTITY')}</td>
                    <td>{money(value(d, 'UNIT_PRICE'))}</td>
                    <td>{money(value(d, 'SUBTOTAL'))}</td>
                    <td>{money(value(d, 'SALE_TOTAL'))}</td>
                    <td style={{ color: numberValue(d, 'OUTSTANDING_AMOUNT') > 0 ? '#ae463d' : 'inherit' }}>
                      {money(value(d, 'OUTSTANDING_AMOUNT'))}
                    </td>
                    <td><PaymentBadge status={stringValue(d, 'PAYMENT_STATUS')} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p style={{ color: 'var(--muted)', padding: '20px 0', textAlign: 'center' }}>No sales found for this customer.</p>
          )}
        </div>
      </Modal>
    )}
  </>;
}

/* ---- PHASE 4: Helper formatters for notifications ---- */
function formatNotifType(type: string) {
  switch (type) {
    case 'LOW_STOCK': return 'Low Stock';
    case 'OUT_OF_STOCK': return 'Out of Stock';
    case 'EXPIRING_30': return 'Expiring (30d)';
    case 'EXPIRING_90': return 'Expiring (90d)';
    case 'EXPIRED': return 'Expired';
    case 'SUPPLIER_PAYMENT_DUE': return 'Supplier Due';
    case 'CUSTOMER_CREDIT_OVERDUE': return 'Customer Credit';
    default: return type;
  }
}

function getNotificationPillClass(type: string) {
  switch (type) {
    case 'EXPIRED':
    case 'OUT_OF_STOCK':
      return 'danger';
    case 'LOW_STOCK':
    case 'EXPIRING_30':
    case 'SUPPLIER_PAYMENT_DUE':
    case 'CUSTOMER_CREDIT_OVERDUE':
      return 'warning';
    case 'EXPIRING_90':
      return 'neutral';
    default:
      return 'neutral';
  }
}

/* ---- PHASE 4: Alerts & Notifications Page ---- */
function AlertsPage({
  notifications,
  search,
  error,
  onRetry,
  onMarkRead,
  onSnooze,
  onResolve,
  onMarkAllRead,
  onRefresh
}: {
  notifications: Row[];
  search: string;
  error?: string | null;
  onRetry?: () => Promise<void>;
  onMarkRead: (id: number) => Promise<void>;
  onSnooze: (id: number, days?: number) => Promise<void>;
  onResolve: (id: number, reason: string, note?: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');

  const [resolveTarget, setResolveTarget] = useState<Row | null>(null);
  const [resolveReason, setResolveReason] = useState('Sold out');
  const [resolveNote, setResolveNote] = useState('');
  const [resolving, setResolving] = useState(false);

  const filtered = useMemo(() => {
    return notifications.filter(n => {
      const status = stringValue(n, 'STATUS');
      const type = stringValue(n, 'TYPE');
      if (statusFilter !== 'ALL' && status !== statusFilter) return false;
      if (typeFilter !== 'ALL' && type !== typeFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        stringValue(n, 'TITLE').toLowerCase().includes(q) ||
        stringValue(n, 'MESSAGE').toLowerCase().includes(q) ||
        type.toLowerCase().includes(q)
      );
    });
  }, [notifications, statusFilter, typeFilter, search]);

  return <>
    <section className="page-heading">
      <div>
        <span className="eyebrow">Operational Alerts</span>
        <h1>Alerts & Notifications</h1>
        <p>Real-time inventory alerts, payment reminders, and expiry flags with mark-as-read, snooze, and resolution capabilities.</p>
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="secondary-button" onClick={onMarkAllRead}><Check size={16} />Mark all read</button>
        <button className="secondary-button" onClick={onRefresh}><RefreshCw size={16} />Refresh alerts</button>
      </div>
    </section>

    {error && (
      <div className="error-banner" style={{
        background: '#feebe8',
        border: '1px solid #f6c8c3',
        borderRadius: 10,
        padding: '14px 18px',
        marginBottom: 20,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        color: '#ae463d'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AlertTriangle size={20} />
          <span><strong>Failed to load notifications:</strong> {error}</span>
        </div>
        {onRetry && (
          <button
            type="button"
            className="secondary-button"
            style={{ borderColor: '#ae463d', color: '#ae463d', background: '#fff' }}
            onClick={onRetry}
          >
            <RefreshCw size={14} /> Retry
          </button>
        )}
      </div>
    )}

    <div className="filter-bar">
      <label className="filter-item">
        <span>Status:</span>
        <select className="filter-select" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="ALL">All Statuses</option>
          <option value="UNREAD">Unread</option>
          <option value="READ">Read</option>
          <option value="SNOOZED">Snoozed</option>
          <option value="RESOLVED">Resolved</option>
        </select>
      </label>
      <label className="filter-item">
        <span>Type:</span>
        <select className="filter-select" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
          <option value="ALL">All Types</option>
          <option value="LOW_STOCK">Low Stock</option>
          <option value="OUT_OF_STOCK">Out of Stock</option>
          <option value="EXPIRING_30">Expiring in 30 days</option>
          <option value="EXPIRING_90">Expiring in 90 days</option>
          <option value="EXPIRED">Expired</option>
          <option value="SUPPLIER_PAYMENT_DUE">Supplier Due</option>
          <option value="CUSTOMER_CREDIT_OVERDUE">Customer Credit Due</option>
        </select>
      </label>
      {(statusFilter !== 'ALL' || typeFilter !== 'ALL') && (
        <button className="table-action" style={{ padding: '8px 12px' }} onClick={() => { setStatusFilter('ALL'); setTypeFilter('ALL'); }}>
          Clear filters
        </button>
      )}
    </div>

    <section className="table-panel">
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Type</th>
              <th>Notification</th>
              <th>Entity</th>
              <th>Created Date</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length ? (
              filtered.map(row => {
                const id = numberValue(row, 'NOTIFICATION_ID');
                const st = stringValue(row, 'STATUS');
                const tp = stringValue(row, 'TYPE');
                const resolvedAt = stringValue(row, 'RESOLVED_AT');
                const resNote = stringValue(row, 'RESOLUTION_NOTE');
                return (
                  <tr key={id} style={{ background: st === 'UNREAD' ? 'rgba(36,91,73,.03)' : 'inherit' }}>
                    <td><span className={`status-pill ${getNotificationPillClass(tp)}`}><i />{formatNotifType(tp)}</span></td>
                    <td>
                      <strong>{stringValue(row, 'TITLE')}</strong>
                      <br />
                      <small style={{ color: 'var(--muted)' }}>{stringValue(row, 'MESSAGE')}</small>
                      {st === 'RESOLVED' && resNote && (
                        <div style={{ marginTop: 4, fontSize: '11px', color: '#065f46' }}>
                          <strong>Reason:</strong> {resNote}
                        </div>
                      )}
                    </td>
                    <td><span style={{ textTransform: 'capitalize' }}>{stringValue(row, 'ENTITY_TYPE')} #{stringValue(row, 'ENTITY_ID')}</span></td>
                    <td>{stringValue(row, 'CREATED_DATE')}</td>
                    <td>
                      {st === 'UNREAD' ? (
                        <span className="status-pill warning"><i />Unread</span>
                      ) : st === 'SNOOZED' ? (
                        <span className="status-pill neutral">Snoozed until {stringValue(row, 'SNOOZED_UNTIL')}</span>
                      ) : st === 'RESOLVED' ? (
                        <div>
                          <span className="status-pill success" style={{ background: '#ecfdf5', color: '#065f46', borderColor: '#a7f3d0' }}>
                            <Check size={11} style={{ marginRight: 3 }} />Resolved
                          </span>
                          {resolvedAt && (
                            <small style={{ display: 'block', color: 'var(--muted)', fontSize: '10px', marginTop: 2 }}>
                              {resolvedAt.slice(0, 10)}
                            </small>
                          )}
                        </div>
                      ) : (
                        <span className="status-pill success"><i />Read</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {st === 'UNREAD' && (
                          <button className="table-action" onClick={() => void onMarkRead(id)}>Mark read</button>
                        )}
                        {st !== 'RESOLVED' && (
                          <button className="table-action" onClick={() => void onSnooze(id, 3)}>Snooze (3d)</button>
                        )}
                        {st !== 'RESOLVED' && (tp.startsWith('EXPIRING') || tp === 'EXPIRED') && (
                          <button
                            className="table-action"
                            style={{ borderColor: '#059669', color: '#059669', fontWeight: 600 }}
                            onClick={() => {
                              setResolveTarget(row);
                              setResolveReason('Sold out');
                              setResolveNote('');
                            }}
                          >
                            Resolve
                          </button>
                        )}
                        {st === 'RESOLVED' && (
                          <span className="resolved-label" style={{ color: '#065f46', fontSize: '12px', fontWeight: 600 }}>Resolved</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr><td className="empty-cell" colSpan={6}>{search ? 'No notifications match your search.' : 'No notifications to display.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-foot">
        <span>{filtered.length} alert{filtered.length === 1 ? '' : 's'}</span>
        <span>Generated by SQLite triggers & hourly schedule</span>
      </div>
    </section>

    {resolveTarget && (
      <Modal
        title="Resolve Expiry Notification"
        eyebrow="Inventory Action"
        onClose={() => setResolveTarget(null)}
      >
        <div style={{ fontSize: 13, lineHeight: 1.6 }}>
          <p>
            Resolving alert for <strong>{stringValue(resolveTarget, 'TITLE')}</strong>:
            <br />
            <span style={{ color: 'var(--muted)' }}>{stringValue(resolveTarget, 'MESSAGE')}</span>
          </p>
          <label style={{ display: 'block', marginTop: 14 }}>
            <span style={{ fontWeight: 600, display: 'block', marginBottom: 6 }}>Action Taken / Reason *</span>
            <select
              className="filter-select"
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }}
              value={resolveReason}
              onChange={e => setResolveReason(e.target.value)}
            >
              <option value="Sold out">Sold out</option>
              <option value="Returned to supplier">Returned to supplier</option>
              <option value="Written off">Written off</option>
              <option value="Other">Other</option>
            </select>
          </label>
          <label style={{ display: 'block', marginTop: 14 }}>
            <span style={{ fontWeight: 600, display: 'block', marginBottom: 6 }}>Resolution Notes (optional)</span>
            <textarea
              rows={3}
              placeholder="e.g. 20 units written off or sent for return"
              value={resolveNote}
              onChange={e => setResolveNote(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line)' }}
            />
          </label>
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={() => setResolveTarget(null)}>Cancel</button>
          <button
            type="button"
            className="primary-button"
            disabled={resolving}
            onClick={async () => {
              try {
                setResolving(true);
                await onResolve(numberValue(resolveTarget, 'NOTIFICATION_ID'), resolveReason, resolveNote);
                setResolveTarget(null);
              } finally {
                setResolving(false);
              }
            }}
          >
            {resolving ? 'Resolving…' : 'Confirm & Resolve'}
          </button>
        </div>
      </Modal>
    )}
  </>;
}

/* ---- PHASE 4: Action Centre Page ---- */
function ActionCentrePage({
  search,
  notify,
  onRefresh,
  prefillPurchase
}: {
  search: string;
  notify: (msg: string, kind?: 'success' | 'error') => void;
  onRefresh: () => Promise<void>;
  prefillPurchase: (p: Record<string, string>) => void;
}) {
  const [tab, setTab] = useState<'reorder' | 'expiring' | 'dead'>('reorder');
  const [reorders, setReorders] = useState<Row[]>([]);
  const [expiring, setExpiring] = useState<Row[]>([]);
  const [deadStock, setDeadStock] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);

  // Expiring filter
  const [bucketFilter, setBucketFilter] = useState('ALL');

  // Modal states
  const [writeOffModal, setWriteOffModal] = useState<Row | null>(null);
  const [returnModal, setReturnModal] = useState<Row | null>(null);
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadActionData = useCallback(async () => {
    try {
      setLoading(true);
      const [rData, eData, dData] = await Promise.all([
        api<Row[]>('/action-centre/reorder'),
        api<Row[]>('/action-centre/expiring'),
        api<Row[]>('/action-centre/dead-stock')
      ]);
      setReorders(rData);
      setExpiring(eData);
      setDeadStock(dData);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadActionData();
  }, [loadActionData]);

  const handleWriteOff = async (e: FormEvent) => {
    e.preventDefault();
    if (!writeOffModal) return;
    try {
      setSubmitting(true);
      const res = await api<{ message: string }>('/action-centre/write-off', {
        method: 'POST',
        body: JSON.stringify({
          batch_id: numberValue(writeOffModal, 'BATCH_ID'),
          quantity: Number(adjustQty),
          reason: adjustReason
        })
      });
      notify(res.message);
      setWriteOffModal(null);
      setAdjustQty('');
      setAdjustReason('');
      await loadActionData();
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Write-off failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReturnSupplier = async (e: FormEvent) => {
    e.preventDefault();
    if (!returnModal) return;
    try {
      setSubmitting(true);
      const res = await api<{ message: string }>('/action-centre/return-supplier', {
        method: 'POST',
        body: JSON.stringify({
          batch_id: numberValue(returnModal, 'BATCH_ID'),
          quantity: Number(adjustQty),
          reason: adjustReason
        })
      });
      notify(res.message);
      setReturnModal(null);
      setAdjustQty('');
      setAdjustReason('');
      await loadActionData();
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Return failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const query = search.trim().toLowerCase();

  const filteredReorders = reorders.filter(r => {
    if (!query) return true;
    return (
      stringValue(r, 'MEDICINE_NAME').toLowerCase().includes(query) ||
      stringValue(r, 'GENERIC_NAME').toLowerCase().includes(query) ||
      stringValue(r, 'PREFERRED_SUPPLIER_NAME').toLowerCase().includes(query)
    );
  });

  const filteredExpiring = expiring.filter(r => {
    if (bucketFilter !== 'ALL' && stringValue(r, 'BUCKET') !== bucketFilter) return false;
    if (!query) return true;
    return (
      stringValue(r, 'MEDICINE_NAME').toLowerCase().includes(query) ||
      stringValue(r, 'BATCH_NUMBER').toLowerCase().includes(query) ||
      stringValue(r, 'SUPPLIER_NAME').toLowerCase().includes(query)
    );
  });

  const filteredDeadStock = deadStock.filter(r => {
    if (!query) return true;
    return (
      stringValue(r, 'MEDICINE_NAME').toLowerCase().includes(query) ||
      stringValue(r, 'BATCH_NUMBER').toLowerCase().includes(query) ||
      stringValue(r, 'SUPPLIER_NAME').toLowerCase().includes(query)
    );
  });

  return <>
    <section className="page-heading">
      <div>
        <span className="eyebrow">Inventory Actions</span>
        <h1>Action Centre</h1>
        <p>Direct decisions for the shopkeeper: smart restocking, expiring risk mitigation, and dead stock clearance.</p>
      </div>
      <button className="secondary-button" onClick={() => void loadActionData()}><RefreshCw size={16} />Refresh actions</button>
    </section>

    <div className="tab-bar">
      <button className={tab === 'reorder' ? 'active' : ''} onClick={() => setTab('reorder')}>
        <PackagePlus size={15} /> Needs Reorder ({reorders.length})
      </button>
      <button className={tab === 'expiring' ? 'active' : ''} onClick={() => setTab('expiring')}>
        <Clock3 size={15} /> Expiring Soon ({expiring.length})
      </button>
      <button className={tab === 'dead' ? 'active' : ''} onClick={() => setTab('dead')}>
        <AlertTriangle size={15} /> Dead Stock ({deadStock.length})
      </button>
    </div>

    {/* TAB 1: Needs Reorder */}
    {tab === 'reorder' && (
      <section className="table-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Category</th>
                <th>Current Stock</th>
                <th>Reorder Level</th>
                <th>Avg Daily Sales (30d)</th>
                <th>Suggested Order</th>
                <th>Preferred Supplier</th>
                <th>Last Unit Price</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="empty-cell" colSpan={9}>Loading reorder suggestions…</td></tr>
              ) : filteredReorders.length ? (
                filteredReorders.map((r, i) => {
                  const stock = numberValue(r, 'CURRENT_STOCK');
                  return (
                    <tr key={i}>
                      <td>
                        <strong>{stringValue(r, 'MEDICINE_NAME')}</strong>
                        <br />
                        <small style={{ color: 'var(--muted)' }}>{stringValue(r, 'GENERIC_NAME')}</small>
                      </td>
                      <td><span className="status-pill neutral">{stringValue(r, 'CATEGORY_NAME')}</span></td>
                      <td>
                        <strong style={{ color: stock === 0 ? '#ae463d' : '#b58105' }}>
                          {stock} units
                        </strong>
                      </td>
                      <td>{numberValue(r, 'REORDER_LEVEL')} units</td>
                      <td>{numberValue(r, 'AVG_DAILY_SALES')} units/day</td>
                      <td>
                        <strong style={{ color: 'var(--forest)' }}>
                          +{numberValue(r, 'SUGGESTED_QUANTITY')} units
                        </strong>
                      </td>
                      <td>{stringValue(r, 'PREFERRED_SUPPLIER_NAME')}</td>
                      <td>{money(value(r, 'LAST_PURCHASE_PRICE'))}</td>
                      <td>
                        <button
                          className="primary-button"
                          style={{ padding: '6px 12px', fontSize: 11 }}
                          onClick={() => prefillPurchase({
                            medicine_id: stringValue(r, 'MEDICINE_ID'),
                            supplier_id: stringValue(r, 'PREFERRED_SUPPLIER_ID') || '1',
                            quantity: String(numberValue(r, 'SUGGESTED_QUANTITY'))
                          })}
                        >
                          Order Stock
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr><td className="empty-cell" colSpan={9}>All medicines are comfortably above reorder thresholds!</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span>{filteredReorders.length} product{filteredReorders.length === 1 ? '' : 's'} require replenishment</span>
          <span>Calculated via v_reorder_suggestions (7-day lead time model)</span>
        </div>
      </section>
    )}

    {/* TAB 2: Expiring Soon */}
    {tab === 'expiring' && <>
      <div className="filter-bar">
        <label className="filter-item">
          <span>Risk Bucket:</span>
          <select className="filter-select" value={bucketFilter} onChange={e => setBucketFilter(e.target.value)}>
            <option value="ALL">All Expiring Buckets</option>
            <option value="EXPIRED">Expired</option>
            <option value="UNDER_30_DAYS">Under 30 Days</option>
            <option value="30_TO_90_DAYS">30–90 Days</option>
          </select>
        </label>
        {bucketFilter !== 'ALL' && (
          <button className="table-action" style={{ padding: '8px 12px' }} onClick={() => setBucketFilter('ALL')}>
            Clear filter
          </button>
        )}
      </div>

      <section className="table-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Batch</th>
                <th>Medicine</th>
                <th>Expiry Date</th>
                <th>Timeline</th>
                <th>Units</th>
                <th>Unit Price</th>
                <th>Value at Risk</th>
                <th>Supplier</th>
                <th>Bucket</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="empty-cell" colSpan={10}>Loading expiring batches…</td></tr>
              ) : filteredExpiring.length ? (
                filteredExpiring.map((r, i) => {
                  const bucket = stringValue(r, 'BUCKET');
                  const days = numberValue(r, 'DAYS_REMAINING');
                  const pillCls = bucket === 'EXPIRED' ? 'danger' : bucket === 'UNDER_30_DAYS' ? 'warning' : 'neutral';
                  const label = bucket === 'EXPIRED' ? 'Expired' : bucket === 'UNDER_30_DAYS' ? '< 30 Days' : '30–90 Days';
                  return (
                    <tr key={i}>
                      <td><strong>{stringValue(r, 'BATCH_NUMBER')}</strong></td>
                      <td>{stringValue(r, 'MEDICINE_NAME')}</td>
                      <td>{formatDate(value(r, 'EXPIRY_DATE'))}</td>
                      <td>
                        <span style={{ color: days < 0 ? '#ae463d' : days <= 30 ? '#b58105' : 'inherit', fontWeight: 600 }}>
                          {days < 0 ? `${Math.abs(days)}d expired` : `${days}d left`}
                        </span>
                      </td>
                      <td>{numberValue(r, 'QUANTITY_AVAILABLE')}</td>
                      <td>{money(value(r, 'SELLING_PRICE'))}</td>
                      <td><strong style={{ color: '#ae463d' }}>{money(value(r, 'VALUE_AT_RISK'))}</strong></td>
                      <td>{stringValue(r, 'SUPPLIER_NAME')}</td>
                      <td><span className={`status-pill ${pillCls}`}><i />{label}</span></td>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            className="table-action"
                            onClick={() => {
                              setWriteOffModal(r);
                              setAdjustQty(stringValue(r, 'QUANTITY_AVAILABLE'));
                              setAdjustReason('Expired inventory write-off');
                            }}
                          >
                            Write off
                          </button>
                          <button
                            className="table-action"
                            onClick={() => {
                              setReturnModal(r);
                              setAdjustQty(stringValue(r, 'QUANTITY_AVAILABLE'));
                              setAdjustReason('Return of near-expiry/expired stock to supplier');
                            }}
                          >
                            Return
                          </button>
                          <button
                            className="table-action"
                            title="Send SMS/Email alerts to customers who bought this expiring batch"
                            onClick={async () => {
                              try {
                                const batchId = numberValue(r, 'BATCH_ID');
                                const res = await api<{ message: string; sent: number; skipped: number; total: number }>(`/batches/${batchId}/expiry-alert-customers`, {
                                  method: 'POST',
                                  body: JSON.stringify({ channels: ['SMS', 'EMAIL'] })
                                });
                                notify(`Expiry alerts: ${res.sent} sent, ${res.skipped} skipped out of ${res.total}`);
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Alert dispatch failed', 'error');
                              }
                            }}
                          >
                            Alert customers
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr><td className="empty-cell" colSpan={10}>No stock expiring within 90 days.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span>{filteredExpiring.length} batch{filteredExpiring.length === 1 ? '' : 'es'} with capital at risk</span>
          <span>Aggregated from v_expiring_risk</span>
        </div>
      </section>
    </>}

    {/* TAB 3: Dead Stock */}
    {tab === 'dead' && (
      <section className="table-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Batch</th>
                <th>Medicine</th>
                <th>Category</th>
                <th>Units In Stock</th>
                <th>Tied Retail Value</th>
                <th>Tied Cost Value</th>
                <th>Last Sale</th>
                <th>Inactive For</th>
                <th>Supplier</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="empty-cell" colSpan={10}>Loading dead stock…</td></tr>
              ) : filteredDeadStock.length ? (
                filteredDeadStock.map((r, i) => (
                  <tr key={i}>
                    <td><strong>{stringValue(r, 'BATCH_NUMBER')}</strong></td>
                    <td>{stringValue(r, 'MEDICINE_NAME')}</td>
                    <td><span className="status-pill neutral">{stringValue(r, 'CATEGORY_NAME')}</span></td>
                    <td>{numberValue(r, 'QUANTITY_AVAILABLE')} units</td>
                    <td>{money(value(r, 'TIED_UP_RETAIL_VALUE'))}</td>
                    <td>{money(value(r, 'TIED_UP_COST_VALUE'))}</td>
                    <td>{formatDate(value(r, 'LAST_SALE_DATE'))}</td>
                    <td><span style={{ color: '#b58105', fontWeight: 600 }}>{numberValue(r, 'DAYS_INACTIVE')} days</span></td>
                    <td>{stringValue(r, 'SUPPLIER_NAME')}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          className="table-action"
                          onClick={() => {
                            setReturnModal(r);
                            setAdjustQty(stringValue(r, 'QUANTITY_AVAILABLE'));
                            setAdjustReason('Return of slow-moving/dead stock');
                          }}
                        >
                          Return
                        </button>
                        <button
                          className="table-action"
                          onClick={() => {
                            setWriteOffModal(r);
                            setAdjustQty(stringValue(r, 'QUANTITY_AVAILABLE'));
                            setAdjustReason('Disposal of obsolete/dead inventory');
                          }}
                        >
                          Write off
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr><td className="empty-cell" colSpan={10}>No dead stock detected! All batches have recent sales.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span>{filteredDeadStock.length} batch{filteredDeadStock.length === 1 ? '' : 'es'} with no sales in 60+ days</span>
          <span>Aggregated from v_dead_stock</span>
        </div>
      </section>
    )}

    {/* Write-Off Dialog */}
    {writeOffModal && (
      <Modal
        title={`Write off stock: ${stringValue(writeOffModal, 'BATCH_NUMBER')}`}
        eyebrow={`Medicine: ${stringValue(writeOffModal, 'MEDICINE_NAME')}`}
        onClose={() => setWriteOffModal(null)}
      >
        <form onSubmit={handleWriteOff} className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
          <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--muted)' }}>
            Writing off reduces live inventory and records an immutable log entry in <code>stock_adjustments</code>.
            Available stock: <strong>{numberValue(writeOffModal, 'QUANTITY_AVAILABLE')} units</strong>.
          </p>
          <label>
            <span>Quantity to write off:</span>
            <input
              type="number"
              min="1"
              max={numberValue(writeOffModal, 'QUANTITY_AVAILABLE')}
              value={adjustQty}
              onChange={e => setAdjustQty(e.target.value)}
              required
            />
          </label>
          <label>
            <span>Reason for write-off:</span>
            <select value={adjustReason} onChange={e => setAdjustReason(e.target.value)} required>
              <option value="Expired inventory write-off">Expired inventory write-off</option>
              <option value="Broken / Damaged container">Broken / Damaged container</option>
              <option value="Contaminated or quality failure">Contaminated or quality failure</option>
              <option value="Inventory audit shrinkage">Inventory audit shrinkage</option>
            </select>
          </label>
          <div className="dialog-actions" style={{ padding: '16px 0 0' }}>
            <button type="button" onClick={() => setWriteOffModal(null)}>Cancel</button>
            <button type="submit" className="primary-button" disabled={submitting}>
              {submitting ? 'Writing off…' : 'Confirm Write Off'}
            </button>
          </div>
        </form>
      </Modal>
    )}

    {/* Return to Supplier Dialog */}
    {returnModal && (
      <Modal
        title={`Return to supplier: ${stringValue(returnModal, 'BATCH_NUMBER')}`}
        eyebrow={`Vendor: ${stringValue(returnModal, 'SUPPLIER_NAME') || 'Supplier'}`}
        onClose={() => setReturnModal(null)}
      >
        <form onSubmit={handleReturnSupplier} className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
          <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--muted)' }}>
            Returning stock removes it from inventory and issues an audit receipt in <code>stock_adjustments</code>.
            Available stock: <strong>{numberValue(returnModal, 'QUANTITY_AVAILABLE')} units</strong>.
          </p>
          <label>
            <span>Quantity to return:</span>
            <input
              type="number"
              min="1"
              max={numberValue(returnModal, 'QUANTITY_AVAILABLE')}
              value={adjustQty}
              onChange={e => setAdjustQty(e.target.value)}
              required
            />
          </label>
          <label>
            <span>Reason for return:</span>
            <select value={adjustReason} onChange={e => setAdjustReason(e.target.value)} required>
              <option value="Return of near-expiry/expired stock to supplier">Near-expiry/expired return under vendor contract</option>
              <option value="Return of slow-moving/dead stock">Slow-moving / Dead stock return</option>
              <option value="Defective batch packaging or seal broken">Defective packaging / Seal broken</option>
              <option value="Recall batch vendor return">Recall batch vendor return</option>
            </select>
          </label>
          <div className="dialog-actions" style={{ padding: '16px 0 0' }}>
            <button type="button" onClick={() => setReturnModal(null)}>Cancel</button>
            <button type="submit" className="primary-button" disabled={submitting}>
              {submitting ? 'Returning…' : 'Confirm Return'}
            </button>
          </div>
        </form>
      </Modal>
    )}
  </>;
}

type TableSpec = { title: string; description: string; columns: string[]; rows: ReactNode[][]; action?: { label: string; mode?: FormMode; run?: () => void } };
function DataPage({ page, data, search, openForm, refreshAlerts, resolveAlert, editMaster, deleteMaster, openCustomerDetail, setPrefillPurchase, onOpenPayment, onOpenInvoice }: {
  page: Exclude<Page, 'Overview' | 'Activity' | 'Traceability' | 'CustomerDetail' | 'Reports' | 'Alerts' | 'ActionCentre'>; data: Dataset; search: string; openForm: (mode: FormMode) => void;
  refreshAlerts: () => void; resolveAlert: (id: unknown) => Promise<void>;
  editMaster: (kind: 'medicine' | 'supplier', row: Row) => void;
  deleteMaster: (kind: 'medicine' | 'supplier', row: Row) => Promise<void>;
  openCustomerDetail: (id: number, name: string) => void;
  setPrefillPurchase: (p: Record<string, string>) => void;
  onOpenPayment: (kind: 'purchase' | 'sale', row: Row) => void;
  onOpenInvoice: (saleId: number) => void;
}) {
  let spec: TableSpec;
  if (page === 'Inventory') {
    spec = {
      title: 'Batch inventory', description: 'Live quantities, prices and expiry positions across every stocked batch.',
      columns: ['Batch', 'Medicine', 'Supplier', 'Available', 'Price', 'Expiry', 'Status'],
      rows: data.batches.map(batch => {
        const isRecalled = stringValue(batch, 'STATUS') === 'RECALLED';
        return [
          <span>{stringValue(batch, 'BATCH_NUMBER')}{isRecalled && <span className="recall-badge">RECALLED</span>}</span>,
          stringValue(batch, 'MEDICINE_NAME'), stringValue(batch, 'SUPPLIER_NAME') || '—',
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{numberValue(batch, 'QUANTITY_AVAILABLE')} <StockBar current={numberValue(batch, 'QUANTITY_AVAILABLE')} reorder={50} /></span>,
          money(value(batch, 'SELLING_PRICE')), formatDate(value(batch, 'EXPIRY_DATE')),
          isRecalled ? <span className="status-pill danger"><i />Recalled</span> : <StockState expiry={value(batch, 'EXPIRY_DATE')} quantity={value(batch, 'QUANTITY_AVAILABLE')} />
        ];
      }),
      action: { label: 'Receive stock', mode: 'purchase' }
    };
  } else if (page === 'Medicines') spec = { title: 'Medicine catalogue', description: 'Products, categories and reorder thresholds in the active catalogue.', columns: ['Medicine', 'Generic name', 'Category', 'Form', 'Strength', 'Manufacturer', 'Stock', 'Reorder', 'Actions'], rows: data.medicines.map(item => [stringValue(item, 'MEDICINE_NAME'), stringValue(item, 'GENERIC_NAME') || '—', stringValue(item, 'CATEGORY_NAME'), stringValue(item, 'DOSAGE_FORM') || '—', stringValue(item, 'STRENGTH') || '—', stringValue(item, 'MANUFACTURER') || '—', numberValue(item, 'TOTAL_STOCK'), numberValue(item, 'REORDER_LEVEL'), <span className="row-actions"><button title="Edit medicine" aria-label="Edit medicine" onClick={() => editMaster('medicine', item)}><Pencil size={14} /></button><button className="danger-action" title="Delete medicine" aria-label="Delete medicine" onClick={() => void deleteMaster('medicine', item)}><Trash2 size={14} /></button></span>]), action: { label: 'Add medicine', mode: 'medicine' } };
  else if (page === 'Suppliers') spec = { title: 'Suppliers', description: 'Approved vendors and their primary contact information.', columns: ['Supplier', 'Contact person', 'Phone', 'Email', 'Actions'], rows: data.suppliers.map(item => [stringValue(item, 'SUPPLIER_NAME'), stringValue(item, 'CONTACT_PERSON') || '—', stringValue(item, 'PHONE') || '—', stringValue(item, 'EMAIL') || '—', <span className="row-actions"><button title="Edit supplier" aria-label="Edit supplier" onClick={() => editMaster('supplier', item)}><Pencil size={14} /></button><button className="danger-action" title="Delete supplier" aria-label="Delete supplier" onClick={() => void deleteMaster('supplier', item)}><Trash2 size={14} /></button></span>]), action: { label: 'Add supplier', mode: 'supplier' } };
  else if (page === 'Purchases') spec = {
    title: 'Stock receipts',
    description: 'Purchase invoices, store receipts and supplier payment status.',
    columns: ['Receipt', 'Invoice', 'Supplier', 'Store', 'Received by', 'Date', 'Quantity', 'Total', 'Outstanding', 'Status', 'Action'],
    rows: data.purchases.map(item => {
      const outstanding = numberValue(item, 'OUTSTANDING_AMOUNT');
      return [
        `#${stringValue(item, 'PURCHASE_ID')}`,
        stringValue(item, 'INVOICE_NUMBER'),
        stringValue(item, 'SUPPLIER_NAME'),
        stringValue(item, 'STORE_NAME') || 'Central Store',
        stringValue(item, 'SHOPKEEPER_NAME') || '—',
        formatDate(value(item, 'PURCHASE_DATE')),
        numberValue(item, 'QUANTITY'),
        money(value(item, 'TOTAL_AMOUNT')),
        <span style={{ color: outstanding > 0 ? '#ae463d' : 'inherit', fontWeight: outstanding > 0 ? 600 : 400 }}>{money(outstanding)}</span>,
        <PaymentBadge status={stringValue(item, 'PAYMENT_STATUS')} />,
        outstanding > 0 ? (
          <button className="table-action" onClick={() => onOpenPayment('purchase', item)}>Record pay</button>
        ) : (
          <span className="resolved-label">Settled</span>
        )
      ];
    }),
    action: { label: 'New receipt', mode: 'purchase' }
  };
  else if (page === 'Sales') {
    spec = {
      title: 'Sales ledger',
      description: 'Completed sales with exact batch allocations and payment status.',
      columns: ['Sale', 'Medicine', 'Batch', 'Customer', 'Store', 'Sold by', 'Payment', 'Quantity', 'Line total', 'Outstanding', 'Status', 'Action'],
      rows: data.sales.map(item => {
        const outstanding = numberValue(item, 'OUTSTANDING_AMOUNT');
        const isScheduled = Number(value(item, 'IS_SCHEDULED')) === 1;
        return [
          <span>{`#${stringValue(item, 'SALE_ID')}`}{isScheduled && <span className="status-pill warning" style={{ fontSize: 9, padding: '1px 5px', marginLeft: 4 }}><i />{stringValue(item, 'SCHEDULE_TYPE')}</span>}</span>,
          stringValue(item, 'MEDICINE_NAME'),
          stringValue(item, 'BATCH_NUMBER'),
          <button className="link-button" onClick={() => openCustomerDetail(numberValue(item, 'CUSTOMER_ID'), stringValue(item, 'CUSTOMER_NAME'))}>{stringValue(item, 'CUSTOMER_NAME')}</button>,
          stringValue(item, 'STORE_NAME') || 'Central Store',
          stringValue(item, 'SHOPKEEPER_NAME') || '—',
          stringValue(item, 'PAYMENT_METHOD'),
          numberValue(item, 'QUANTITY'),
          money(value(item, 'SUBTOTAL')),
          <span style={{ color: outstanding > 0 ? '#ae463d' : 'inherit', fontWeight: outstanding > 0 ? 600 : 400 }}>{money(outstanding)}</span>,
          <PaymentBadge status={stringValue(item, 'PAYMENT_STATUS')} />,
          <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            {outstanding > 0 ? (
              <button className="table-action" onClick={() => onOpenPayment('sale', item)}>Receive pay</button>
            ) : (
              <span className="resolved-label">Settled</span>
            )}
            <button className="table-action" title="GST Invoice" onClick={() => onOpenInvoice(numberValue(item, 'SALE_ID'))}>Invoice</button>
          </span>
        ];
      }),
      action: { label: 'New sale', mode: 'sale' }
    };
  } else if (page === 'Expiry') {
    const expiryRows = data.alerts.map(item => [stringValue(item, 'MEDICINE_NAME'), stringValue(item, 'BATCH_NUMBER'), formatDate(value(item, 'EXPIRY_DATE')), numberValue(item, 'QUANTITY_AVAILABLE'), <StockState expiry={value(item, 'EXPIRY_DATE')} quantity={value(item, 'QUANTITY_AVAILABLE')} />, stringValue(item, 'STATUS') === 'ACTIVE' ? <button className="table-action" onClick={() => void resolveAlert(value(item, 'ALERT_ID'))}>Resolve</button> : <span className="resolved-label">Resolved</span>]);
    spec = { title: 'Expiry centre', description: 'Review active expiry warnings and close alerts after stock is handled.', columns: ['Medicine', 'Batch', 'Expiry', 'Units', 'Position', 'Action'], rows: expiryRows, action: { label: 'Refresh alerts', run: refreshAlerts } };
  } else {
    const reportRows = [
      ...data.lowStock.map(item => ['Low stock', stringValue(item, 'MEDICINE_NAME'), `${numberValue(item, 'TOTAL_STOCK')} units`, `Reorder at ${numberValue(item, 'REORDER_LEVEL')}`, <span className="status-pill danger"><i />Action needed</span>]),
      ...data.expired.map(item => ['Expired stock', stringValue(item, 'MEDICINE_NAME'), stringValue(item, 'BATCH_NUMBER'), formatDate(value(item, 'EXPIRY_DATE')), <span className="status-pill danger"><i />Blocked</span>]),
      ...data.nearExpiry.map(item => ['Near expiry', stringValue(item, 'MEDICINE_NAME'), stringValue(item, 'BATCH_NUMBER'), formatDate(value(item, 'EXPIRY_DATE')), <span className="status-pill warning"><i />Monitor</span>])
    ];
    spec = { title: 'Operational reports', description: 'Exception-based reporting for purchasing and stock-control decisions.', columns: ['Report', 'Medicine', 'Reference', 'Detail', 'Status'], rows: reportRows };
  }

  const query = search.trim().toLowerCase();
  const filtered = query ? spec.rows.filter(row => row.some(cell => typeof cell !== 'object' && String(cell).toLowerCase().includes(query))) : spec.rows;
  return <>
    <section className="page-heading"><div><span className="eyebrow">Pharmacy workspace</span><h1>{spec.title}</h1><p>{spec.description}</p></div>
      {spec.action && <button className="primary-button" onClick={() => spec.action?.run ? spec.action.run() : spec.action?.mode && openForm(spec.action.mode)}><Plus size={17} />{spec.action.label}</button>}
    </section>
    <section className="table-panel"><div className="table-scroll"><table><thead><tr>{spec.columns.map(column => <th key={column}>{column}</th>)}</tr></thead>
      <tbody>{filtered.length ? filtered.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>) : <tr><td className="empty-cell" colSpan={spec.columns.length}>{query ? 'No records match your search.' : 'No records to display.'}</td></tr>}</tbody>
    </table></div><div className="table-foot"><span>{filtered.length} record{filtered.length === 1 ? '' : 's'}</span><span>{query ? `Filtered by "${search}"` : 'Live inventory data'}</span></div></section>
  </>;
}

function ActionForm({ mode, data, editRow, prefill, onClose, onSuccess }: { mode: FormMode; data: Dataset; editRow: Row | null; prefill?: Record<string, string> | null; onClose: () => void; onSuccess: (message: string) => Promise<void> }) {
  const initialFields: Record<string, string> = editRow
    ? Object.fromEntries(Object.entries(editRow).map(([key, val]) => [key.toLowerCase(), String(val ?? '')]))
    : prefill
    ? { ...prefill, payment_method: 'CASH', store_id: '1', shopkeeper_id: '1' }
    : { payment_method: 'CASH', store_id: '1', shopkeeper_id: '1' };
  const [fields, setFields] = useState<Record<string, string>>(initialFields);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [substitutes, setSubstitutes] = useState<Row[]>([]);
  const set = (name: string, next: string) => setFields(current => ({ ...current, [name]: next }));
  const titles: Record<FormMode, [string, string]> = { sale: ['Record a new sale', 'Stock out'], purchase: ['Receive supplier stock', 'Stock in'], medicine: [editRow ? 'Edit medicine' : 'Add a medicine', 'Catalogue'], supplier: [editRow ? 'Edit supplier' : 'Add a supplier', 'Vendor directory'] };

  // Phase 5: Detect scheduled drug and low stock for substitutes
  const selectedMed = useMemo(() => {
    if (mode !== 'sale' || !fields.medicine_id) return null;
    return data.medicines.find(m => String(value(m, 'MEDICINE_ID')) === fields.medicine_id) || null;
  }, [mode, fields.medicine_id, data.medicines]);

  const isScheduledDrug = selectedMed && Number(value(selectedMed, 'IS_SCHEDULED')) === 1;
  const selectedStock = selectedMed ? Number(value(selectedMed, 'TOTAL_STOCK') ?? 0) : 0;

  useEffect(() => {
    if (mode === 'sale' && fields.medicine_id && selectedStock === 0) {
      api<Row[]>(`/medicines/${fields.medicine_id}/substitutes`)
        .then(setSubstitutes)
        .catch(err => {
          setSubstitutes([]);
          setFormError('Could not load substitutes: ' + (err instanceof Error ? err.message : String(err)));
        });
    } else {
      setSubstitutes([]);
    }
  }, [mode, fields.medicine_id, selectedStock]);

  // Disable Save when phone or email fields have validation errors
  const hasFieldError = useMemo(() => {
    if (mode === 'supplier') return !!(getPhoneError(fields.phone || '', false) || getEmailError(fields.email || '', false));
    if (mode === 'sale') return !!(getPhoneError(fields.customer_phone || '', false) || getEmailError(fields.customer_email || '', false));
    return false;
  }, [mode, fields.phone, fields.email, fields.customer_phone, fields.customer_email]);

  async function submit(event: FormEvent) {
    event.preventDefault(); setSaving(true); setFormError('');
    try {
      let endpoint = `/${mode}s`;
      let payload: Record<string, string | number> = { ...fields };
      if (mode === 'sale') payload = { ...fields, medicine_id: Number(fields.medicine_id), quantity: Number(fields.quantity), store_id: Number(fields.store_id || 1), shopkeeper_id: Number(fields.shopkeeper_id || 1) };
      if (mode === 'medicine') payload = { ...fields, category_id: Number(fields.category_id), reorder_level: Number(fields.reorder_level || 10) };
      if (mode === 'purchase') payload = { ...fields, supplier_id: Number(fields.supplier_id), medicine_id: Number(fields.medicine_id), quantity: Number(fields.quantity), unit_price: Number(fields.unit_price), selling_price: Number(fields.selling_price), store_id: Number(fields.store_id || 1), shopkeeper_id: Number(fields.shopkeeper_id || 1), paid_amount: Number(fields.paid_amount || 0) };
      const id = editRow ? Number(value(editRow, mode === 'medicine' ? 'MEDICINE_ID' : 'SUPPLIER_ID')) : null;
      if (editRow && (mode === 'medicine' || mode === 'supplier')) endpoint += `/${id}`;
      const result = await api<{ message: string }>(endpoint, { method: editRow ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      await onSuccess(result.message);
    } catch (caught) { setFormError(caught instanceof Error ? caught.message : 'Unable to save the record'); }
    finally { setSaving(false); }
  }

  return <Modal title={titles[mode][0]} eyebrow={titles[mode][1]} onClose={onClose}><form onSubmit={submit}>
    <div className="form-grid">
      {mode === 'supplier' && <><Field initial={fields.supplier_name} name="supplier_name" label="Supplier name" set={set} /><Field initial={fields.contact_person} name="contact_person" label="Contact person" set={set} required={false} /><PhoneField name="phone" label="Phone" initial={fields.phone} set={set} required={false} /><EmailField name="email" label="Email" initial={fields.email} set={set} required={false} /></>}
      {mode === 'medicine' && <><Field initial={fields.medicine_name} name="medicine_name" label="Medicine name" set={set} /><Field initial={fields.generic_name} name="generic_name" label="Generic name" set={set} required={false} /><SelectField initial={fields.category_id} name="category_id" label="Category" rows={data.categories} idKey="CATEGORY_ID" labelKey="CATEGORY_NAME" set={set} /><Field initial={fields.manufacturer} name="manufacturer" label="Manufacturer" set={set} required={false} /><Field initial={fields.dosage_form} name="dosage_form" label="Dosage form" set={set} required={false} /><Field initial={fields.strength} name="strength" label="Strength" set={set} required={false} /><Field initial={fields.reorder_level} name="reorder_level" label="Reorder level" type="number" min="0" set={set} /></>}
      {mode === 'sale' && <>
        <SelectField name="medicine_id" label="Medicine" rows={data.medicines} idKey="MEDICINE_ID" labelKey="MEDICINE_NAME" set={set} />
        {isScheduledDrug && <div style={{ gridColumn: '1/-1', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <Shield size={16} style={{ color: '#dc2626', flexShrink: 0 }} />
          <span><strong style={{ color: '#dc2626' }}>{stringValue(selectedMed!, 'SCHEDULE_TYPE')}</strong> — Doctor name and prescription number are mandatory for this drug.</span>
        </div>}
        {selectedStock === 0 && fields.medicine_id && <div style={{ gridColumn: '1/-1', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 8, padding: '8px 12px', fontSize: 13 }}>
          <div style={{ fontWeight: 600, color: '#92400e', marginBottom: 4 }}><AlertTriangle size={14} style={{ verticalAlign: -2, marginRight: 4 }} />Out of stock</div>
          {substitutes.length > 0 && <><div style={{ color: '#78716c', marginBottom: 6 }}>Same-salt substitutes available:</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {substitutes.map(sub => <button type="button" key={stringValue(sub, 'SUBSTITUTE_MEDICINE_ID')} className="table-action"
              style={{ fontSize: 12, padding: '3px 10px' }}
              onClick={() => { set('medicine_id', stringValue(sub, 'SUBSTITUTE_MEDICINE_ID')); setSubstitutes([]); }}>
              {stringValue(sub, 'SUBSTITUTE_NAME')} ({stringValue(sub, 'SUBSTITUTE_STRENGTH')}) — {numberValue(sub, 'AVAILABLE_STOCK')} units @ {money(value(sub, 'SELLING_PRICE'))}
            </button>)}
          </div></>}
          {substitutes.length === 0 && <span style={{ color: '#78716c' }}>No same-salt substitutes available.</span>}
        </div>}
        <Field name="customer_name" label="Customer" placeholder="Walk-in Customer" set={set} required={false} />
        <PhoneField name="customer_phone" label="Customer phone" set={set} required={false} />
        <EmailField name="customer_email" label="Customer email" set={set} required={false} />
        <SelectField initial={fields.store_id || '1'} name="store_id" label="Store" rows={data.stores} idKey="STORE_ID" labelKey="STORE_NAME" set={set} />
        <SelectField initial={fields.shopkeeper_id || '1'} name="shopkeeper_id" label="Dispensed by" rows={data.shopkeepers} idKey="SHOPKEEPER_ID" labelKey="NAME" set={set} />
        <Field name="quantity" label="Quantity" type="number" min="1" set={set} />
        <label><span>Payment method</span><select value={fields.payment_method} onChange={event => set('payment_method', event.target.value)}><option>CASH</option><option>UPI</option><option>CARD</option><option>OTHER</option></select></label>
        {isScheduledDrug && <>
          <Field name="doctor_name" label="Doctor name" set={set} />
          <Field name="prescription_number" label="Prescription / Rx number" set={set} />
        </>}
      </>}
      {mode === 'purchase' && <>
        <SelectField initial={fields.supplier_id} name="supplier_id" label="Supplier" rows={data.suppliers} idKey="SUPPLIER_ID" labelKey="SUPPLIER_NAME" set={set} />
        <SelectField initial={fields.medicine_id} name="medicine_id" label="Medicine" rows={data.medicines} idKey="MEDICINE_ID" labelKey="MEDICINE_NAME" set={set} />
        <SelectField initial={fields.store_id || '1'} name="store_id" label="Store" rows={data.stores} idKey="STORE_ID" labelKey="STORE_NAME" set={set} />
        <SelectField initial={fields.shopkeeper_id || '1'} name="shopkeeper_id" label="Received by" rows={data.shopkeepers} idKey="SHOPKEEPER_ID" labelKey="NAME" set={set} />
        <Field initial={fields.invoice_number} name="invoice_number" label="Invoice number" set={set} />
        <Field initial={fields.batch_number} name="batch_number" label="Batch number" set={set} />
        <Field initial={fields.manufacture_date} name="manufacture_date" label="Manufacture date" type="date" set={set} />
        <Field initial={fields.expiry_date} name="expiry_date" label="Expiry date" type="date" set={set} />
        <Field initial={fields.quantity} name="quantity" label="Quantity" type="number" min="1" set={set} />
        <Field initial={fields.unit_price} name="unit_price" label="Purchase price" type="number" min="0" step="0.01" set={set} />
        <Field initial={fields.selling_price} name="selling_price" label="Selling price" type="number" min="0" step="0.01" set={set} />
        <Field initial={fields.paid_amount || '0'} name="paid_amount" label="Initial payment (₹)" type="number" min="0" step="0.01" set={set} required={false} />
      </>}
    </div>
    {formError && <div className="form-error"><AlertTriangle size={16} />{formError}</div>}
    <div className="dialog-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={saving || hasFieldError} type="submit">{saving ? 'Saving…' : 'Save record'}</button></div>
  </form></Modal>;
}

function Field({ name, label, type = 'text', required = true, min, step, placeholder, initial = '', set }: { name: string; label: string; type?: string; required?: boolean; min?: string; step?: string; placeholder?: string; initial?: string; set: (name: string, value: string) => void }) {
  return <label><span>{label}</span><input required={required} type={type} min={min} step={step} placeholder={placeholder} defaultValue={initial} onChange={event => set(name, event.target.value)} /></label>;
}

function PhoneField({ name, label, required = false, initial = '', set }: { name: string; label: string; required?: boolean; initial?: string; set: (n: string, v: string) => void }) {
  const [val, setVal] = useState(initial);
  const [touched, setTouched] = useState(false);
  const err = getPhoneError(val, required);
  return (
    <label>
      <span>{label}{required && ' *'}</span>
      <div className={`phone-input-wrap${touched && err ? ' input-invalid' : ''}`}>
        <span className="phone-prefix">+91</span>
        <input
          type="tel"
          inputMode="numeric"
          maxLength={14}
          value={val}
          placeholder="98765 43210"
          onChange={e => { const s = sanitizePhoneInput(e.target.value); setVal(s); set(name, s); }}
          onBlur={() => setTouched(true)}
          required={required}
        />
      </div>
      {touched && err && <span className="field-error-text">{err}</span>}
    </label>
  );
}

function EmailField({ name, label, required = false, initial = '', set }: { name: string; label: string; required?: boolean; initial?: string; set: (n: string, v: string) => void }) {
  const [val, setVal] = useState(initial);
  const [touched, setTouched] = useState(false);
  const err = getEmailError(val, required);
  return (
    <label>
      <span>{label}{required && ' *'}</span>
      <input
        type="email"
        className={touched && err ? 'input-invalid' : ''}
        maxLength={254}
        value={val}
        placeholder="name@example.com"
        onChange={e => { setVal(e.target.value); set(name, e.target.value); }}
        onBlur={() => setTouched(true)}
        required={required}
      />
      {touched && err && <span className="field-error-text">{err}</span>}
    </label>
  );
}

function SelectField({ name, label, rows, idKey, labelKey, initial = '', set }: { name: string; label: string; rows: Row[]; idKey: string; labelKey: string; initial?: string; set: (name: string, value: string) => void }) {
  return <label><span>{label}</span><select required defaultValue={initial} onChange={event => set(name, event.target.value)}><option value="" disabled>Select {label.toLowerCase()}</option>{rows.map(row => <option key={stringValue(row, idKey)} value={stringValue(row, idKey)}>{stringValue(row, labelKey)}</option>)}</select></label>;
}

/* ---- TASK 1 & 2: Traceability Page ---- */
function TraceabilityPage({ notify, onRefresh, onNavigateToNotice }: { notify: (msg: string, kind?: 'success' | 'error') => void; onRefresh: () => void; onNavigateToNotice?: (batchId: number) => void }) {
  const [tab, setTab] = useState<'journey' | 'recall'>('journey');
  const [batchInput, setBatchInput] = useState('');
  const [journeyData, setJourneyData] = useState<Row[] | null>(null);
  const [recallCustomers, setRecallCustomers] = useState<Row[] | null>(null);
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [journeyError, setJourneyError] = useState('');

  const searchBatch = async () => {
    if (!batchInput.trim()) return;
    setJourneyLoading(true); setJourneyError('');
    try {
      const data = await api<Row[]>(`/batch-journey/${encodeURIComponent(batchInput.trim())}`);
      setJourneyData(data);
      // Also load recall customers
      if (data.length > 0) {
        const batchId = numberValue(data[0], 'BATCH_ID');
        const customers = await api<Row[]>(`/batches/${batchId}/recall-customers`);
        setRecallCustomers(customers);
      }
    } catch (err) {
      setJourneyError(err instanceof Error ? err.message : 'Batch not found');
      setJourneyData(null); setRecallCustomers(null);
    } finally { setJourneyLoading(false); }
  };

  const recallBatch = async () => {
    if (!journeyData?.length) return;
    const batchId = numberValue(journeyData[0], 'BATCH_ID');
    const batchNum = stringValue(journeyData[0], 'BATCH_NUMBER');
    if (!window.confirm(`Mark batch ${batchNum} as RECALLED? This will block all future sales from this batch.`)) return;
    try {
      await api(`/batches/${batchId}/recall`, { method: 'POST' });
      notify(`Batch ${batchNum} recalled successfully`);
      onRefresh();
      await searchBatch(); // Refresh data
    } catch (err) { notify(err instanceof Error ? err.message : 'Recall failed', 'error'); }
  };

  // Extract journey summary
  const summary = useMemo(() => {
    if (!journeyData?.length) return null;
    const first = journeyData[0];
    const totalReceived: number = journeyData.reduce((s: { total: number; purchaseIds: Set<number> }, r: Row) => {
      if (numberValue(r, 'PURCHASED_QUANTITY') > 0 && !s.purchaseIds.has(numberValue(r, 'PURCHASE_ID'))) {
        s.purchaseIds.add(numberValue(r, 'PURCHASE_ID'));
        s.total += numberValue(r, 'PURCHASED_QUANTITY');
      }
      return s;
    }, { total: 0, purchaseIds: new Set<number>() }).total;
    const salesMap = new Map<number, Row>();
    journeyData.forEach(r => { if (numberValue(r, 'SALE_ID')) salesMap.set(numberValue(r, 'SALE_ID'), r); });
    const totalSold = Array.from(salesMap.values()).reduce((s, r) => s + numberValue(r, 'SOLD_QUANTITY'), 0);
    const remaining = numberValue(first, 'QUANTITY_AVAILABLE');
    return { totalReceived, totalSold, remaining, pctSold: totalReceived ? Math.round((totalSold / totalReceived) * 100) : 0, batchStatus: stringValue(first, 'BATCH_STATUS') };
  }, [journeyData]);

  // Unique purchases and sales
  const purchases = useMemo(() => {
    if (!journeyData?.length) return [];
    const map = new Map<number, Row>();
    journeyData.forEach(r => { if (numberValue(r, 'PURCHASE_ID')) map.set(numberValue(r, 'PURCHASE_ID'), r); });
    return Array.from(map.values());
  }, [journeyData]);

  const sales = useMemo(() => {
    if (!journeyData?.length) return [];
    const map = new Map<number, Row>();
    journeyData.forEach(r => { if (numberValue(r, 'SALE_ID')) map.set(numberValue(r, 'SALE_ID'), r); });
    return Array.from(map.values());
  }, [journeyData]);

  return <>
    <section className="page-heading"><div><span className="eyebrow">Batch traceability</span><h1>Track every batch from source to sale.</h1><p>Search a batch number to view its full journey and recall history.</p></div></section>

    <div className="tab-bar">
      <button className={tab === 'journey' ? 'active' : ''} onClick={() => setTab('journey')}><GitBranch size={15} /> Batch Journey</button>
      <button className={tab === 'recall' ? 'active' : ''} onClick={() => setTab('recall')}><Shield size={15} /> Recall</button>
    </div>

    <div className="trace-search">
      <input value={batchInput} onChange={e => setBatchInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && searchBatch()} placeholder="Enter batch number (e.g. PCM-A1)" />
      <button className="primary-button" onClick={searchBatch} disabled={journeyLoading}><Search size={16} />{journeyLoading ? 'Searching…' : 'Search'}</button>
    </div>
    {journeyError && <div className="form-error" style={{ margin: '0 0 16px' }}><AlertTriangle size={16} />{journeyError}</div>}

    {tab === 'journey' && journeyData && summary && <>
      <div className="journey-summary">
        <div className="journey-stat"><span>Total Received</span><strong>{summary.totalReceived}</strong></div>
        <div className="journey-stat"><span>Total Sold</span><strong>{summary.totalSold}</strong></div>
        <div className="journey-stat"><span>Remaining</span><strong>{summary.remaining}</strong></div>
        <div className="journey-stat"><span>% Sold</span><strong>{summary.pctSold}%</strong></div>
        {summary.batchStatus === 'RECALLED' && <div className="journey-stat recalled"><span>Status</span><strong>RECALLED</strong></div>}
      </div>

      <div className="timeline">
        {/* Supplier */}
        <div className="timeline-item">
          <div className="timeline-dot supplier" /><div className="timeline-content">
            <span className="timeline-label">Supplier</span>
            <strong>{stringValue(journeyData[0], 'SUPPLIER_NAME')}</strong>
            <small>{stringValue(journeyData[0], 'SUPPLIER_CONTACT')} · {stringValue(journeyData[0], 'SUPPLIER_PHONE')}</small>
          </div>
        </div>

        {/* Purchases */}
        {purchases.map(p => <div key={numberValue(p, 'PURCHASE_ID')} className="timeline-item">
          <div className="timeline-dot purchase" /><div className="timeline-content">
            <span className="timeline-label">Purchase #{stringValue(p, 'INVOICE_NUMBER')}</span>
            <strong>{numberValue(p, 'PURCHASED_QUANTITY')} units @ {money(value(p, 'COST_PRICE'))}/unit</strong>
            <small>{formatDate(value(p, 'PURCHASE_DATE'))}</small>
          </div>
        </div>)}

        {/* Batch received */}
        <div className="timeline-item">
          <div className="timeline-dot batch" /><div className="timeline-content">
            <span className="timeline-label">Batch {stringValue(journeyData[0], 'BATCH_NUMBER')}</span>
            <strong>{stringValue(journeyData[0], 'MEDICINE_NAME')} ({stringValue(journeyData[0], 'STRENGTH')})</strong>
            <small>Expiry: {formatDate(value(journeyData[0], 'EXPIRY_DATE'))} · Price: {money(value(journeyData[0], 'SELLING_PRICE'))}</small>
          </div>
        </div>

        {/* Sales */}
        {sales.map(s => <div key={numberValue(s, 'SALE_ID')} className="timeline-item">
          <div className="timeline-dot sale" /><div className="timeline-content">
            <span className="timeline-label">Sale #{numberValue(s, 'SALE_ID')}</span>
            <strong>{numberValue(s, 'SOLD_QUANTITY')} units to {stringValue(s, 'CUSTOMER_NAME')}</strong>
            <small>{formatDate(value(s, 'SALE_DATE'))} · {stringValue(s, 'PAYMENT_METHOD')}</small>
          </div>
        </div>)}

        {/* Remaining */}
        <div className="timeline-item">
          <div className="timeline-dot remaining" /><div className="timeline-content">
            <span className="timeline-label">Current Stock</span>
            <strong>{summary.remaining} units remaining</strong>
          </div>
        </div>
      </div>
    </>}

    {tab === 'recall' && journeyData && <>
      <section className="page-heading" style={{ marginTop: 20 }}><div><span className="eyebrow">Recall management</span><h2>Customers who bought batch {stringValue(journeyData[0], 'BATCH_NUMBER')}</h2></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {summary?.batchStatus !== 'RECALLED' && <button className="primary-button danger-btn" onClick={recallBatch}><Shield size={16} />Mark as recalled</button>}
          {onNavigateToNotice && (
            <button className="primary-button" onClick={() => onNavigateToNotice(numberValue(journeyData[0], 'BATCH_ID'))}>
              <Send size={15} />Send alert to customers
            </button>
          )}
        </div>
      </section>

      {summary?.batchStatus === 'RECALLED' && <div className="recall-banner"><Shield size={18} /> This batch has been recalled. No further sales are allowed.</div>}

      <section className="table-panel"><div className="table-scroll"><table><thead><tr>
        <th>Customer</th><th>Phone</th><th>Email</th><th>Quantity</th><th>Date</th><th>Amount</th>
      </tr></thead><tbody>
        {recallCustomers?.length ? recallCustomers.map((c, i) => <tr key={i}>
          <td><strong>{stringValue(c, 'CUSTOMER_NAME')}</strong></td>
          <td>{stringValue(c, 'CUSTOMER_PHONE') || '—'}</td>
          <td>{stringValue(c, 'CUSTOMER_EMAIL') || '—'}</td>
          <td>{numberValue(c, 'QUANTITY_BOUGHT')}</td>
          <td>{formatDate(value(c, 'SALE_DATE'))}</td>
          <td>{money(value(c, 'SUBTOTAL'))}</td>
        </tr>) : <tr><td className="empty-cell" colSpan={6}>No customers bought this batch.</td></tr>}
      </tbody></table></div></section>
    </>}
  </>;
}

/* ---- PHASE 6: Safety Notices & Alert Chain Page ---- */
function SafetyNoticesPage({
  data,
  search,
  notify,
  onRefresh,
  initialNoticeId
}: {
  data: Dataset;
  search: string;
  notify: (msg: string, kind?: 'success' | 'error') => void;
  onRefresh: () => void;
  initialNoticeId?: number | null;
}) {
  const [tab, setTab] = useState<'inbox' | 'raise' | 'customers' | 'expiry' | 'outbox'>('inbox');
  const [config, setConfig] = useState<{ emailConfigured: boolean; emailStatus: string; senderAddress: string; cronEnabled: boolean } | null>(null);
  const [notices, setNotices] = useState<Row[]>([]);
  const [deliveries, setDeliveries] = useState<Row[]>([]);
  const [expiringBatches, setExpiringBatches] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Shop Settings & Test Email modals
  const [shopSettingsOpen, setShopSettingsOpen] = useState(false);
  const [shopEmail, setShopEmail] = useState('');
  const [shopPhone, setShopPhone] = useState('');
  const [shopName, setShopName] = useState('');
  const [savingShop, setSavingShop] = useState(false);
  const [shopEmailTouched, setShopEmailTouched] = useState(false);
  const [shopPhoneTouched, setShopPhoneTouched] = useState(false);
  const [testEmailOpen, setTestEmailOpen] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);

  // Selected Detail Modal & Acknowledge Modal
  const [activeNotice, setActiveNotice] = useState<Row | null>(null);
  const [noticeDetail, setNoticeDetail] = useState<(Row & { deliveries?: Row[] }) | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [ackModalOpen, setAckModalOpen] = useState(false);
  const [ackModalNotice, setAckModalNotice] = useState<Row | null>(null);
  const [ackReplyText, setAckReplyText] = useState('Stock quarantined in secure dispensary. Dispensing halted.');
  const [submittingAck, setSubmittingAck] = useState(false);

  // Filters
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterType, setFilterType] = useState('ALL');
  const [filterSeverity, setFilterSeverity] = useState('ALL');
  const [outboxDirection, setOutboxDirection] = useState('ALL');
  const [outboxChannel, setOutboxChannel] = useState('ALL');
  const [outboxStatus, setOutboxStatus] = useState('ALL');

  // Form: Raise Notice (Supplier)
  const [raiseBatchId, setRaiseBatchId] = useState<string>('');
  const [raiseNoticeType, setRaiseNoticeType] = useState('RECALL');
  const [raiseSeverity, setRaiseSeverity] = useState('CRITICAL');
  const [raiseTitle, setRaiseTitle] = useState('');
  const [raiseMessage, setRaiseMessage] = useState('');
  const [raiseActionRequired, setRaiseActionRequired] = useState('Quarantine stock immediately. Cease dispensing and alert affected customers.');
  const [confirmRaiseOpen, setConfirmRaiseOpen] = useState(false);
  const [submittingRaise, setSubmittingRaise] = useState(false);

  // Form: Notify Customers (Shopkeeper)
  const [selectedNoticeForCust, setSelectedNoticeForCust] = useState<string>('');
  const [affectedCustomers, setAffectedCustomers] = useState<Row[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [sendChannels, setSendChannels] = useState<{ sms: boolean; email: boolean }>({ sms: true, email: true });
  const [customPharmacistNote, setCustomPharmacistNote] = useState('');
  const [confirmNotifyOpen, setConfirmNotifyOpen] = useState(false);
  const [dispatchingCustomers, setDispatchingCustomers] = useState(false);
  const [dispatchSummary, setDispatchSummary] = useState<{ sent: number; failed: number; skipped: number; skippedAlreadySent: number; skippedAlreadySentNames: string[]; total: number } | null>(null);
  // Per-customer checkbox selection (customer_id → boolean). Initialized to true (all ticked) for pending customers.
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<Set<number>>(new Set());
  // Track single-send in progress by customer_id
  const [singleSendingId, setSingleSendingId] = useState<number | null>(null);

  // Load config & initial notices
  const loadNotices = useCallback(async () => {
    try {
      setLoading(true);
      const [cfg, noticeList, outboxList, expList] = await Promise.all([
        api<{ emailConfigured: boolean; emailStatus: string; senderAddress: string; cronEnabled: boolean }>('/notify-config').catch(err => {
          notify('Failed to load email config: ' + (err instanceof Error ? err.message : String(err)), 'error');
          return { emailConfigured: false, emailStatus: 'Not configured', senderAddress: '', cronEnabled: false };
        }),
        api<Row[]>('/safety-notices'),
        api<Row[]>('/notice-deliveries'),
        api<Row[]>('/action-centre/expiring-risk').catch(err => {
          notify('Failed to load expiring risk: ' + (err instanceof Error ? err.message : String(err)), 'error');
          return [];
        })
      ]);
      setConfig(cfg);
      setNotices(noticeList);
      setDeliveries(outboxList);
      setExpiringBatches(expList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load safety notices data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNotices();
  }, [loadNotices]);

  // Handle initial notice selection
  useEffect(() => {
    if (initialNoticeId && notices.length > 0) {
      const match = notices.find(n => numberValue(n, 'BATCH_ID') === initialNoticeId || numberValue(n, 'NOTICE_ID') === initialNoticeId);
      if (match) {
        setActiveNotice(match);
        setSelectedNoticeForCust(stringValue(match, 'NOTICE_ID'));
        setTab('customers');
      }
    }
  }, [initialNoticeId, notices]);

  // Load detail when active notice changes
  useEffect(() => {
    if (!activeNotice) {
      setNoticeDetail(null);
      return;
    }
    const noticeId = numberValue(activeNotice, 'NOTICE_ID');
    setLoadingDetail(true);
    api<Row & { deliveries?: Row[] }>(`/safety-notices/${noticeId}`)
      .then(setNoticeDetail)
      .catch(err => notify(err instanceof Error ? err.message : 'Error loading notice details', 'error'))
      .finally(() => setLoadingDetail(false));
  }, [activeNotice, notify]);

  // Load affected customers when target notice changes in Notify Customers tab
  useEffect(() => {
    if (!selectedNoticeForCust) {
      setAffectedCustomers([]);
      setSelectedCustomerIds(new Set());
      return;
    }
    setLoadingCustomers(true);
    api<Row[]>(`/safety-notices/${selectedNoticeForCust}/affected-customers`)
      .then(custs => {
        setAffectedCustomers(custs);
        // Auto-tick all pending customers (not yet alerted, has at least one valid channel)
        const pendingIds = new Set<number>(
          custs
            .filter(c => (Number(c.already_notified ?? c.ALREADY_NOTIFIED) === 0))
            .map(c => Number(c.customer_id ?? c.CUSTOMER_ID))
        );
        setSelectedCustomerIds(pendingIds);
      })
      .catch(err => notify(err instanceof Error ? err.message : 'Failed to load affected customers', 'error'))
      .finally(() => setLoadingCustomers(false));
  }, [selectedNoticeForCust, notify]);

  // Selected batch for Raise form
  const selectedRaiseBatch = useMemo(() => {
    if (!raiseBatchId) return null;
    return data.batches.find(b => String(value(b, 'BATCH_ID')) === raiseBatchId) || null;
  }, [raiseBatchId, data.batches]);

  // Auto-fill template title & message when batch/type changes in Raise form
  useEffect(() => {
    if (selectedRaiseBatch) {
      const med = stringValue(selectedRaiseBatch, 'MEDICINE_NAME');
      const bNum = stringValue(selectedRaiseBatch, 'BATCH_NUMBER');
      if (!raiseTitle) {
        setRaiseTitle(`${raiseSeverity} ${raiseNoticeType.replace(/_/g, ' ')}: ${med} (${bNum})`);
      }
      if (!raiseMessage) {
        setRaiseMessage(`Safety advisory issued for ${med} batch ${bNum} due to reported quality control discrepancy.`);
      }
    }
  }, [selectedRaiseBatch, raiseNoticeType, raiseSeverity, raiseTitle, raiseMessage]);

  // Raise Notice Submit
  const handleRaiseSubmit = async () => {
    if (!raiseBatchId || !raiseTitle.trim() || !raiseMessage.trim()) return;
    try {
      setSubmittingRaise(true);
      const res = await api<{ message: string; notice_id: number; dispatched_messages: number }>('/safety-notices', {
        method: 'POST',
        body: JSON.stringify({
          batch_id: Number(raiseBatchId),
          notice_type: raiseNoticeType,
          severity: raiseSeverity,
          title: raiseTitle.trim(),
          message: raiseMessage.trim(),
          action_required: raiseActionRequired.trim(),
          created_by: 'Distributor Safety Assurance'
        })
      });
      notify(`${res.message} (${res.dispatched_messages} shop notifications dispatched)`);
      setConfirmRaiseOpen(false);
      setRaiseTitle('');
      setRaiseMessage('');
      setRaiseBatchId('');
      onRefresh();
      await loadNotices();
      setTab('inbox');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create notice', 'error');
    } finally {
      setSubmittingRaise(false);
    }
  };

  // Notify Customers Submit
  const handleCustomerNotifySubmit = async (overrideIds?: number[]) => {
    if (!selectedNoticeForCust) return;
    const channels: string[] = [];
    if (sendChannels.sms) channels.push('SMS');
    if (sendChannels.email) channels.push('EMAIL');
    if (!channels.length) {
      notify('Please select at least one channel (SMS or Email)', 'error');
      return;
    }
    // Use overrideIds for single-send, or selectedCustomerIds for bulk
    const customerIds = overrideIds ?? Array.from(selectedCustomerIds);

    try {
      setDispatchingCustomers(true);
      const res = await api<{ message: string; sent: number; failed: number; skipped: number; skippedAlreadySent: number; skippedAlreadySentNames: string[]; total: number }>(
        `/safety-notices/${selectedNoticeForCust}/notify-customers`,
        {
          method: 'POST',
          body: JSON.stringify({
            channels,
            custom_note: customPharmacistNote.trim() || null,
            customer_ids: customerIds
          })
        }
      );
      setDispatchSummary(res);
      notify(`Alerts sent: ${res.sent} sent, ${res.skippedAlreadySent} already alerted (skipped), ${res.skipped} skipped (no contact), ${res.failed} failed`);
      setConfirmNotifyOpen(false);
      // Reload customers to reflect updated alerted status
      setLoadingCustomers(true);
      api<Row[]>(`/safety-notices/${selectedNoticeForCust}/affected-customers`)
        .then(custs => {
          setAffectedCustomers(custs);
          const pendingIds = new Set<number>(
            custs
              .filter(c => Number(c.already_notified ?? c.ALREADY_NOTIFIED) === 0)
              .map(c => Number(c.customer_id ?? c.CUSTOMER_ID))
          );
          setSelectedCustomerIds(pendingIds);
        })
        .finally(() => setLoadingCustomers(false));
      await loadNotices();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Customer alert dispatch failed', 'error');
    } finally {
      setDispatchingCustomers(false);
    }
  };

  // Single customer send
  const handleSingleCustomerSend = async (custId: number) => {
    setSingleSendingId(custId);
    try {
      await handleCustomerNotifySubmit([custId]);
    } finally {
      setSingleSendingId(null);
    }
  };

  // Acknowledge notice
  const handleAcknowledge = async () => {
    if (!ackModalNotice) return;
    const noticeId = numberValue(ackModalNotice, 'NOTICE_ID');
    try {
      setSubmittingAck(true);
      await api(`/safety-notices/${noticeId}/acknowledge`, {
        method: 'POST',
        body: JSON.stringify({ reply_message: ackReplyText.trim() })
      });
      notify('Notice acknowledged and supplier notified');
      setAckModalOpen(false);
      setAckModalNotice(null);
      await loadNotices();
      if (activeNotice && numberValue(activeNotice, 'NOTICE_ID') === noticeId) {
        const updated = await api<Row & { deliveries?: Row[] }>(`/safety-notices/${noticeId}`);
        setNoticeDetail(updated);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Acknowledgement failed', 'error');
    } finally {
      setSubmittingAck(false);
    }
  };

  // Close notice
  const handleCloseNotice = async (noticeId: number) => {
    if (!window.confirm('Are you sure you want to mark this safety notice as CLOSED?')) return;
    try {
      await api(`/safety-notices/${noticeId}/close`, { method: 'POST', body: JSON.stringify({ notes: 'Resolved by pharmacy team' }) });
      notify('Safety notice closed successfully');
      await loadNotices();
      setActiveNotice(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to close notice', 'error');
    }
  };

  // Retry outbox delivery
  const handleRetryDelivery = async (deliveryId: number) => {
    try {
      const res = await api<{ message: string; status: string }>(`/notices/deliveries/${deliveryId}/retry`, { method: 'POST' });
      notify(res.message);
      await loadNotices();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Retry failed', 'error');
    }
  };

  // Quick single batch customer expiry alert
  const handleBatchExpiryAlert = async (batchId: number, batchNumber: string) => {
    if (!window.confirm(`Dispatch expiry reminder alerts to all customers who received batch ${batchNumber}?`)) return;
    try {
      const res = await api<{ message: string; sent: number; skipped: number; total: number }>(`/batches/${batchId}/expiry-alert-customers`, {
        method: 'POST',
        body: JSON.stringify({ channels: ['SMS', 'EMAIL'] })
      });
      notify(`Expiry reminders: ${res.sent} sent, ${res.skipped} skipped out of ${res.total}`);
      await loadNotices();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to dispatch expiry reminders', 'error');
    }
  };

  // Filtered lists
  const query = search.trim().toLowerCase();
  const filteredNotices = useMemo(() => {
    return notices.filter(n => {
      const statusMatch = filterStatus === 'ALL' || stringValue(n, 'STATUS') === filterStatus;
      const typeMatch = filterType === 'ALL' || stringValue(n, 'NOTICE_TYPE') === filterType;
      const severityMatch = filterSeverity === 'ALL' || stringValue(n, 'SEVERITY') === filterSeverity;
      const searchMatch = !query ||
        stringValue(n, 'TITLE').toLowerCase().includes(query) ||
        stringValue(n, 'MEDICINE_NAME').toLowerCase().includes(query) ||
        stringValue(n, 'BATCH_NUMBER').toLowerCase().includes(query) ||
        stringValue(n, 'SUPPLIER_NAME').toLowerCase().includes(query);
      return statusMatch && typeMatch && severityMatch && searchMatch;
    });
  }, [notices, filterStatus, filterType, filterSeverity, query]);

  const filteredDeliveries = useMemo(() => {
    return deliveries.filter(d => {
      const dirMatch = outboxDirection === 'ALL' || stringValue(d, 'DIRECTION') === outboxDirection;
      const chanMatch = outboxChannel === 'ALL' || stringValue(d, 'CHANNEL') === outboxChannel;
      const statMatch = outboxStatus === 'ALL' || stringValue(d, 'STATUS') === outboxStatus;
      const searchMatch = !query ||
        stringValue(d, 'DESTINATION').toLowerCase().includes(query) ||
        stringValue(d, 'RECIPIENT_NAME').toLowerCase().includes(query) ||
        stringValue(d, 'BODY').toLowerCase().includes(query) ||
        stringValue(d, 'NOTICE_TITLE').toLowerCase().includes(query);
      return dirMatch && chanMatch && statMatch && searchMatch;
    });
  }, [deliveries, outboxDirection, outboxChannel, outboxStatus, query]);

  // Notice counts
  const openCount = notices.filter(n => stringValue(n, 'STATUS') === 'OPEN').length;
  const ackCount = notices.filter(n => stringValue(n, 'STATUS') === 'ACKNOWLEDGED').length;
  const criticalCount = notices.filter(n => stringValue(n, 'SEVERITY') === 'CRITICAL' && stringValue(n, 'STATUS') === 'OPEN').length;

  return <>
    <section className="page-heading">
      <div>
        <span className="eyebrow">Supply Chain Safety & Alert Chain</span>
        <h1>Safety Notices & Patient Alert Chain</h1>
        <p>Real-time notifications spanning Supplier $\rightarrow$ Store Pharmacist $\rightarrow$ Customer over verified Email and SMS.</p>
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="secondary-button" onClick={async () => {
          try {
            const s = await api<Row>('/shop-settings');
            setShopEmail(stringValue(s, 'EMAIL'));
            setShopPhone(stringValue(s, 'PHONE'));
            setShopName(stringValue(s, 'STORE_NAME'));
          } catch { /* ignore */ }
          setShopSettingsOpen(true);
        }}><Settings size={16} />Shop Settings</button>
        <button className="secondary-button" onClick={() => setTestEmailOpen(true)}><Mail size={16} />Test Email</button>
        <button className="primary-button" onClick={() => setTab('raise')}><Plus size={16} />Raise Notice</button>
      </div>
    </section>

    {/* Email status info */}
    {config && !config.emailConfigured && (
      <div className="form-error" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
        <AlertTriangle size={16} />
        <span><strong>Email: Not configured</strong> — Set SMTP_HOST, SMTP_USER, SMTP_PASS in <code>backend/.env</code> to enable automatic email delivery. Messages will be saved as FAILED.</span>
      </div>
    )}

    {error && <div className="form-error" style={{ marginBottom: 16 }}><AlertTriangle size={16} />{error}</div>}

    {/* Summary metrics */}
    <div className="metrics-grid" style={{ marginBottom: 20 }}>
      <div className="metric-card">
        <span>Open Safety Notices</span>
        <strong>{openCount}</strong>
        <small>{criticalCount > 0 ? `${criticalCount} CRITICAL priority action required` : 'Routine monitoring'}</small>
      </div>
      <div className="metric-card">
        <span>Acknowledged by Pharmacy</span>
        <strong>{ackCount}</strong>
        <small>Quarantine & audit actions recorded</small>
      </div>
      <div className="metric-card">
        <span>Total Alert Messages</span>
        <strong>{deliveries.length}</strong>
        <small>{deliveries.filter(d => stringValue(d, 'STATUS') === 'SENT').length} successfully delivered across channels</small>
      </div>
      <div className="metric-card">
        <span>Email Delivery</span>
        <strong style={{ fontSize: 18, color: config?.emailConfigured ? '#16a34a' : '#d97706' }}>{config?.emailStatus || 'Not configured'}</strong>
        <small>{config?.senderAddress ? `Sender: ${config.senderAddress}` : 'Configure SMTP in backend/.env'}</small>
      </div>
    </div>

    {/* Tabs */}
    <div className="tab-bar">
      <button className={tab === 'inbox' ? 'active' : ''} onClick={() => setTab('inbox')}>
        <ShieldAlert size={15} /> Inbox / Notices {openCount > 0 && <span className="notification-badge" style={{ position: 'relative', top: -1, right: -4 }}>{openCount}</span>}
      </button>
      <button className={tab === 'raise' ? 'active' : ''} onClick={() => setTab('raise')}>
        <Radio size={15} /> Raise Notice (Supplier)
      </button>
      <button className={tab === 'customers' ? 'active' : ''} onClick={() => setTab('customers')}>
        <Send size={15} /> Notify Customers (Shopkeeper)
      </button>
      <button className={tab === 'expiry' ? 'active' : ''} onClick={() => setTab('expiry')}>
        <Clock3 size={15} /> Expiry Alerts ({expiringBatches.length})
      </button>
      <button className={tab === 'outbox' ? 'active' : ''} onClick={() => setTab('outbox')}>
        <Mail size={15} /> Outbox / History ({deliveries.length})
      </button>
    </div>

    {/* ======================================================= */}
    {/* TAB 1: INBOX / NOTICES */}
    {/* ======================================================= */}
    {tab === 'inbox' && (
      <>
        <div className="filter-bar">
          <div className="filter-item">
            <span>Status</span>
            <select className="filter-select" value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
              <option value="ALL">All Statuses</option>
              <option value="OPEN">Open</option>
              <option value="ACKNOWLEDGED">Acknowledged</option>
              <option value="CLOSED">Closed</option>
            </select>
          </div>
          <div className="filter-item">
            <span>Notice Type</span>
            <select className="filter-select" value={filterType} onChange={e => setFilterType(e.target.value)}>
              <option value="ALL">All Types</option>
              <option value="RECALL">Recall</option>
              <option value="QUALITY_ISSUE">Quality Issue</option>
              <option value="MISPLACED_OR_MISLABELLED">Misplaced / Mislabelled</option>
              <option value="EXPIRY_WARNING">Expiry Warning</option>
            </select>
          </div>
          <div className="filter-item">
            <span>Severity</span>
            <select className="filter-select" value={filterSeverity} onChange={e => setFilterSeverity(e.target.value)}>
              <option value="ALL">All Severities</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="state-card"><span className="loader" /><p>Loading safety notices…</p></div>
        ) : filteredNotices.length ? (
          <div>
            {filteredNotices.map((n, i) => {
              const severity = stringValue(n, 'SEVERITY');
              const status = stringValue(n, 'STATUS');
              const noticeId = numberValue(n, 'NOTICE_ID');
              return (
                <div key={i} className="notice-card">
                  <div className="notice-card-head">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                        <span className={`severity-pill ${severity}`}>{severity}</span>
                        <span className="status-pill neutral">{stringValue(n, 'NOTICE_TYPE').replace(/_/g, ' ')}</span>
                        <span className={`status-pill ${status === 'OPEN' ? 'warning' : status === 'ACKNOWLEDGED' ? 'success' : 'neutral'}`}>
                          <i />{status}
                        </span>
                      </div>
                      <h3 className="notice-card-title">{stringValue(n, 'TITLE')}</h3>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="table-action" onClick={() => setActiveNotice(n)}>
                        View Details & Timeline
                      </button>
                      <button
                        className="table-action"
                        title="Forward notice to patients who bought this batch"
                        onClick={() => {
                          setSelectedNoticeForCust(String(noticeId));
                          setTab('customers');
                        }}
                      >
                        <Send size={13} style={{ marginRight: 4 }} />Forward to Customers
                      </button>
                    </div>
                  </div>

                  <p style={{ margin: '8px 0', fontSize: 13, color: 'var(--ink)' }}>{stringValue(n, 'MESSAGE')}</p>

                  <div style={{ background: '#fffbeb', border: '1px solid #fef3c7', borderRadius: 8, padding: '8px 12px', fontSize: 12, margin: '10px 0' }}>
                    <strong style={{ color: '#92400e' }}>Action Required:</strong> {stringValue(n, 'ACTION_REQUIRED')}
                  </div>

                  <div className="notice-meta">
                    <span><strong>Product:</strong> {stringValue(n, 'MEDICINE_NAME')}</span>
                    <span><strong>Batch:</strong> {stringValue(n, 'BATCH_NUMBER')}</span>
                    <span><strong>Supplier:</strong> {stringValue(n, 'SUPPLIER_NAME')}</span>
                    <span><strong>Created:</strong> {formatDate(value(n, 'CREATED_AT'))}</span>
                    <span><strong>Messages Sent:</strong> {numberValue(n, 'SENT_DELIVERIES')} / {numberValue(n, 'TOTAL_DELIVERIES')}</span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="state-card">
            <h2>No safety notices found</h2>
            <p>{query ? 'No notices matched your current search filters.' : 'All pharmaceuticals are in compliant status.'}</p>
          </div>
        )}
      </>
    )}

    {/* ======================================================= */}
    {/* TAB 2: RAISE NOTICE (SUPPLIER) */}
    {/* ======================================================= */}
    {tab === 'raise' && (
      <div className="table-panel" style={{ padding: 24, maxWidth: 840, margin: '0 auto' }}>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>Issue Regulatory Safety Notice</h2>
        <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 20 }}>
          Suppliers and safety officers can issue notices for a batch. System automatically resolves all stores and shopkeepers that received this batch and dispatches immediate Email and SMS alerts.
        </p>

        <form onSubmit={e => { e.preventDefault(); setConfirmRaiseOpen(true); }}>
          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <label style={{ gridColumn: '1/-1' }}>
              <span>Target Medicine Batch *</span>
              <select required value={raiseBatchId} onChange={e => setRaiseBatchId(e.target.value)}>
                <option value="">Select a batch to inspect...</option>
                {data.batches.map((b, i) => (
                  <option key={i} value={stringValue(b, 'BATCH_ID')}>
                    {stringValue(b, 'BATCH_NUMBER')} — {stringValue(b, 'MEDICINE_NAME')} ({numberValue(b, 'QUANTITY_AVAILABLE')} units, Exp: {formatDate(value(b, 'EXPIRY_DATE'))})
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span>Notice Type *</span>
              <select value={raiseNoticeType} onChange={e => setRaiseNoticeType(e.target.value)}>
                <option value="RECALL">Recall (Mandatory Stock Quarantine)</option>
                <option value="QUALITY_ISSUE">Quality Issue</option>
                <option value="MISPLACED_OR_MISLABELLED">Misplaced or Mislabelled</option>
                <option value="EXPIRY_WARNING">Expiry Warning</option>
              </select>
            </label>

            <label>
              <span>Severity Level *</span>
              <select value={raiseSeverity} onChange={e => setRaiseSeverity(e.target.value)}>
                <option value="CRITICAL">Critical (Life Safety / Immediate Halt)</option>
                <option value="HIGH">High Priority</option>
                <option value="MEDIUM">Medium Priority</option>
                <option value="LOW">Low / Advisory</option>
              </select>
            </label>

            <label style={{ gridColumn: '1/-1' }}>
              <span>Notice Title *</span>
              <input required value={raiseTitle} onChange={e => setRaiseTitle(e.target.value)} placeholder="e.g. Urgent Class I Recall: Lot CTZ-C1" />
            </label>

            <label style={{ gridColumn: '1/-1' }}>
              <span>Issue Description / Defect Details *</span>
              <textarea
                required
                rows={3}
                value={raiseMessage}
                onChange={e => setRaiseMessage(e.target.value)}
                placeholder="Explain the reason for this safety notice clearly..."
                style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--line)' }}
              />
            </label>

            <label style={{ gridColumn: '1/-1' }}>
              <span>Mandatory Action Required by Pharmacy *</span>
              <textarea
                required
                rows={2}
                value={raiseActionRequired}
                onChange={e => setRaiseActionRequired(e.target.value)}
                placeholder="Specific instructions for the shopkeeper (quarantine, forward to patients, etc.)..."
                style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--line)' }}
              />
            </label>
          </div>

          {/* Live Preview */}
          <div style={{ marginTop: 20, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
            <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)' }}>
              Live Message Dispatch Preview
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginTop: 10 }}>
              <div>
                <strong style={{ fontSize: 12, color: 'var(--ink)' }}>📱 SMS to Pharmacist (under 300 chars):</strong>
                <div className="preview-box">
                  {`[${raiseSeverity}] NOTICE: ${raiseNoticeType} for ${selectedRaiseBatch ? stringValue(selectedRaiseBatch, 'MEDICINE_NAME') : 'Medicine'} (Batch ${selectedRaiseBatch ? stringValue(selectedRaiseBatch, 'BATCH_NUMBER') : 'BATCH'}, Exp ${selectedRaiseBatch ? formatDate(value(selectedRaiseBatch, 'EXPIRY_DATE')) : 'DATE'}). Action: ${raiseActionRequired.slice(0, 110)}. MedLedger Alert.`}
                </div>
              </div>
              <div>
                <strong style={{ fontSize: 12, color: 'var(--ink)' }}>✉️ Email Subject & Body Preview:</strong>
                <div className="preview-box">
                  <strong>Subject: [{raiseSeverity}] SAFETY NOTICE: {raiseNoticeType} - {selectedRaiseBatch ? stringValue(selectedRaiseBatch, 'MEDICINE_NAME') : 'Medicine'}</strong>{'\n\n'}
                  {raiseMessage || 'Description will appear here...'}{'\n\n'}
                  <strong>Action:</strong> {raiseActionRequired}
                </div>
              </div>
            </div>
          </div>

          <div className="dialog-actions" style={{ padding: '20px 0 0' }}>
            <button type="button" onClick={() => setTab('inbox')}>Cancel</button>
            <button className="primary-button" type="submit" disabled={!raiseBatchId || submittingRaise}>
              {submittingRaise ? 'Dispatching…' : 'Review & Dispatch Safety Notice'}
            </button>
          </div>
        </form>

        {/* Confirmation modal */}
        {confirmRaiseOpen && (
          <Modal title="Confirm Safety Notice Dispatch" eyebrow="Supplier Verification" onClose={() => setConfirmRaiseOpen(false)}>
            <div style={{ fontSize: 13, lineHeight: 1.6 }}>
              <p>You are about to issue a <strong>{raiseSeverity} {raiseNoticeType}</strong> for batch <strong>{selectedRaiseBatch ? stringValue(selectedRaiseBatch, 'BATCH_NUMBER') : ''}</strong>.</p>
              <div style={{ background: '#fef2f2', border: '1px solid #fee2e2', borderRadius: 8, padding: '12px 16px', margin: '14px 0' }}>
                <strong style={{ color: '#b91c1c' }}>Notice Consequences:</strong>
                <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                  {raiseNoticeType === 'RECALL' && (raiseSeverity === 'HIGH' || raiseSeverity === 'CRITICAL') && (
                    <li>Batch will be marked <strong>RECALLED</strong> in the database, blocking all future point-of-sale dispenses via SQL trigger.</li>
                  )}
                  <li>All store branches and verified shopkeepers who purchased this batch will receive immediate Email and SMS dispatch.</li>
                  <li>Audit trail entries and bell notification alerts will be created.</li>
                </ul>
              </div>
            </div>
            <div className="dialog-actions">
              <button type="button" onClick={() => setConfirmRaiseOpen(false)}>Cancel</button>
              <button className="primary-button" disabled={submittingRaise} onClick={handleRaiseSubmit}>
                {submittingRaise ? 'Broadcasting…' : 'Confirm & Dispatch to Stores'}
              </button>
            </div>
          </Modal>
        )}
      </div>
    )}

    {/* ======================================================= */}
    {/* TAB 3: NOTIFY CUSTOMERS (SHOPKEEPER) */}
    {/* ======================================================= */}
    {tab === 'customers' && (
      <div>
        <div className="table-panel" style={{ padding: 20, marginBottom: 20 }}>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>Forward Safety Alert to Patients</h2>
          <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 16 }}>
            Select an open safety notice. MedLedger identifies every customer who purchased medication from this batch and prepares personalized, calm patient safety communications.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <label>
              <span>Select Active Safety Notice *</span>
              <select value={selectedNoticeForCust} onChange={e => setSelectedNoticeForCust(e.target.value)}>
                <option value="">Select a notice to review affected patients...</option>
                {notices.map((n, i) => (
                  <option key={i} value={stringValue(n, 'NOTICE_ID')}>
                    #{stringValue(n, 'NOTICE_ID')} [{stringValue(n, 'SEVERITY')}] {stringValue(n, 'MEDICINE_NAME')} (Batch: {stringValue(n, 'BATCH_NUMBER')}) — {stringValue(n, 'TITLE')}
                  </option>
                ))}
              </select>
            </label>

            <div>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', display: 'block', marginBottom: 8 }}>
                Delivery Channels
              </span>
              <div style={{ display: 'flex', gap: 20, paddingTop: 6 }}>
                <label className="checkbox-label">
                  <input type="checkbox" checked={sendChannels.sms} onChange={e => setSendChannels(s => ({ ...s, sms: e.target.checked }))} />
                  <span>SMS Alert (+91...)</span>
                </label>
                <label className="checkbox-label">
                  <input type="checkbox" checked={sendChannels.email} onChange={e => setSendChannels(s => ({ ...s, email: e.target.checked }))} />
                  <span>Email Notice</span>
                </label>
              </div>
            </div>

            <label style={{ gridColumn: '1/-1' }}>
              <span>Custom Pharmacist Note (Optional)</span>
              <input
                value={customPharmacistNote}
                onChange={e => setCustomPharmacistNote(e.target.value)}
                placeholder="e.g. Please bring unused tablets to Counter 2 at MedLedger Central Pharmacy for immediate replacement."
              />
            </label>
          </div>
        </div>

        {/* Affected customers table */}
        {(() => {
          // Compute pending vs alerted counts for the button
          const pendingCustomers = affectedCustomers.filter(c => Number(c.already_notified ?? c.ALREADY_NOTIFIED) === 0);
          const alertedCustomers = affectedCustomers.filter(c => Number(c.already_notified ?? c.ALREADY_NOTIFIED) > 0);
          // Pending customers that have at least one valid channel AND are checked
          const checkedPendingIds = Array.from(selectedCustomerIds).filter(id =>
            pendingCustomers.some(c => Number(c.customer_id ?? c.CUSTOMER_ID) === id)
          );
          const pendingWithChannel = pendingCustomers.filter(c => {
            const hasPhone = !!c.has_valid_phone && (c.NOTIFY_SMS ?? c.notify_sms) !== 0;
            const hasEmail = !!c.has_valid_email && (c.NOTIFY_EMAIL ?? c.notify_email) !== 0;
            return hasPhone || hasEmail;
          });
          const selectedCount = checkedPendingIds.length;
          return (
        <section className="table-panel">
          <div className="dialog-head" style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)' }}>
            <div>
              <span className="eyebrow">Customer Traceability</span>
              <h2>Affected Customers ({affectedCustomers.length} Identified)</h2>
            </div>
            {affectedCustomers.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                {selectedCount > 0 ? (
                  <button
                    className="primary-button"
                    disabled={dispatchingCustomers}
                    onClick={() => setConfirmNotifyOpen(true)}
                  >
                    <Send size={15} />Alert pending customers ({selectedCount})
                  </button>
                ) : (
                  <button className="primary-button" disabled style={{ opacity: 0.5 }}>
                    <Send size={15} />All customers already alerted
                  </button>
                )}
                {alertedCustomers.length > 0 && (
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {alertedCustomers.length} already alerted will be skipped
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 32 }}></th>
                  <th>Patient Name</th>
                  <th>Contact Phone</th>
                  <th>Contact Email</th>
                  <th>Units Bought</th>
                  <th>Last Dispensed</th>
                  <th>Channel Eligibility</th>
                  <th>Previous Alert</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {loadingCustomers ? (
                  <tr><td className="empty-cell" colSpan={9}>Searching customer dispensation records…</td></tr>
                ) : affectedCustomers.length ? (
                  affectedCustomers.map((c, i) => {
                    const custId = Number(c.customer_id ?? c.CUSTOMER_ID);
                    const custName = stringValue(c, 'CUSTOMER_NAME');
                    const notifySms = (c.NOTIFY_SMS ?? c.notify_sms) !== 0;
                    const notifyEmail = (c.NOTIFY_EMAIL ?? c.notify_email) !== 0;
                    const hasPhone = !!c.has_valid_phone;
                    const hasEmail = !!c.has_valid_email;
                    const alreadySent = Number(c.already_notified ?? c.ALREADY_NOTIFIED) > 0;
                    const alertedAt = stringValue(c, 'alerted_at') || stringValue(c, 'ALERTED_AT');
                    const isChecked = selectedCustomerIds.has(custId);
                    const isSendingThis = singleSendingId === custId;
                    return (
                      <tr key={i} style={{ opacity: alreadySent ? 0.75 : 1 }}>
                        <td style={{ textAlign: 'center' }}>
                          {alreadySent ? (
                            <span title="Already alerted — cannot re-select" style={{ color: '#10b981', fontSize: 16 }}>🔒</span>
                          ) : (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={e => {
                                setSelectedCustomerIds(prev => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(custId); else next.delete(custId);
                                  return next;
                                });
                              }}
                              title={`${isChecked ? 'Deselect' : 'Select'} ${custName}`}
                            />
                          )}
                        </td>
                        <td><strong>{custName}</strong></td>
                        <td>{stringValue(c, 'PHONE') || '—'} {!hasPhone && <span style={{ color: '#ef4444', fontSize: 10 }}>(Invalid)</span>}</td>
                        <td>{stringValue(c, 'EMAIL') || '—'} {!hasEmail && <span style={{ color: '#ef4444', fontSize: 10 }}>(Invalid)</span>}</td>
                        <td>{numberValue(c, 'QUANTITY_BOUGHT')} units</td>
                        <td>{formatDate(value(c, 'LAST_PURCHASE_DATE'))}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <span className={`channel-pill SMS`} style={{ opacity: hasPhone && notifySms ? 1 : 0.4 }} title={!hasPhone ? 'Invalid or missing phone number' : !notifySms ? 'Customer opted out of SMS' : 'SMS eligible'}>
                              SMS {notifySms ? '✓' : 'Opted-out'}
                            </span>
                            <span className={`channel-pill EMAIL`} style={{ opacity: hasEmail && notifyEmail ? 1 : 0.4 }} title={!hasEmail ? 'Invalid or missing email address' : !notifyEmail ? 'Customer opted out of email' : 'Email eligible'}>
                              Email {notifyEmail ? '✓' : 'Opted-out'}
                            </span>
                          </div>
                        </td>
                        <td>
                          {alreadySent ? (
                            <span className="status-pill success" title={alertedAt ? `Alerted at ${alertedAt}` : 'Already alerted'}>
                              <i />Alerted{alertedAt ? ` · ${new Date(alertedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
                            </span>
                          ) : (
                            <span className="status-pill neutral"><i />Pending</span>
                          )}
                        </td>
                        <td>
                          {alreadySent ? (
                            <span style={{ fontSize: 11, color: 'var(--muted)' }}>—</span>
                          ) : (
                            <button
                              className="table-action"
                              disabled={isSendingThis || dispatchingCustomers}
                              onClick={() => handleSingleCustomerSend(custId)}
                              title={`Send alert to ${custName} only`}
                            >
                              {isSendingThis ? '…' : <><Send size={12} style={{ marginRight: 4 }} />Send</>}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td className="empty-cell" colSpan={9}>
                      {selectedNoticeForCust ? 'No customers have purchased medication from this batch.' : 'Please select an active safety notice above.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
          );
        })()}

        {/* Dispatch Results Summary Card */}
        {dispatchSummary && (
          <div className="table-panel" style={{ padding: 20, marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}><CheckCircle2 size={18} style={{ color: '#10b981', verticalAlign: -3, marginRight: 6 }} />Dispatch Completed</h3>
              <button className="table-action" onClick={() => setDispatchSummary(null)}>Dismiss</button>
            </div>
            <div className="results-summary-grid">
              <div className="results-summary-card">
                <strong style={{ color: '#10b981' }}>{dispatchSummary.sent}</strong>
                <span>Sent (Delivered)</span>
              </div>
              <div className="results-summary-card">
                <strong style={{ color: '#6366f1' }}>{dispatchSummary.skippedAlreadySent}</strong>
                <span>Already Alerted (skipped)</span>
              </div>
              <div className="results-summary-card">
                <strong style={{ color: '#f59e0b' }}>{dispatchSummary.skipped}</strong>
                <span>Skipped (Opt-out / No contact)</span>
              </div>
              <div className="results-summary-card">
                <strong style={{ color: '#ef4444' }}>{dispatchSummary.failed}</strong>
                <span>Failed</span>
              </div>
              <div className="results-summary-card">
                <strong style={{ color: 'var(--ink)' }}>{dispatchSummary.total}</strong>
                <span>Total Processed</span>
              </div>
            </div>
            {dispatchSummary.skippedAlreadySentNames && dispatchSummary.skippedAlreadySentNames.length > 0 && (
              <div style={{ marginTop: 12, fontSize: 12, color: 'var(--muted)', background: '#f1f5f9', borderRadius: 8, padding: '8px 12px' }}>
                <strong>Already-alerted (skipped):</strong> {dispatchSummary.skippedAlreadySentNames.join(', ')}
              </div>
            )}
          </div>
        )}

        {/* Confirmation Modal */}
        {confirmNotifyOpen && (() => {
          const pendingCustomers = affectedCustomers.filter(c => Number(c.already_notified ?? c.ALREADY_NOTIFIED) === 0);
          const alertedCustomers = affectedCustomers.filter(c => Number(c.already_notified ?? c.ALREADY_NOTIFIED) > 0);
          const selectedForSend = pendingCustomers.filter(c => selectedCustomerIds.has(Number(c.customer_id ?? c.CUSTOMER_ID)));
          const skippedCount = pendingCustomers.length - selectedForSend.length;
          return (
          <Modal title="Confirm Customer Safety Alert" eyebrow="Patient Communication" onClose={() => setConfirmNotifyOpen(false)}>
            <div style={{ fontSize: 13, lineHeight: 1.6 }}>
              <p>
                Send to <strong>{selectedForSend.length} patient{selectedForSend.length !== 1 ? 's' : ''}</strong>:{' '}
                {selectedForSend.map(c => stringValue(c, 'CUSTOMER_NAME')).join(', ')}.
              </p>
              {(alertedCustomers.length > 0 || skippedCount > 0) && (
                <p style={{ color: 'var(--muted)' }}>
                  {[alertedCustomers.length > 0 && `${alertedCustomers.length} already-alerted customer${alertedCustomers.length !== 1 ? 's' : ''} will be skipped.`, skippedCount > 0 && `${skippedCount} deselected customer${skippedCount !== 1 ? 's' : ''} will not receive an alert.`].filter(Boolean).join(' ')}
                </p>
              )}
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, margin: '14px 0' }}>
                <strong>Patient SMS Preview:</strong>
                <div className="preview-box">
                  {`MedLedger Alert: Batch of medication purchased from MedLedger Central Pharmacy has a safety notice. Please stop using & visit/call pharmacy (080-22345678). ${customPharmacistNote ? `Note: ${customPharmacistNote}` : ''}`}
                </div>
              </div>
              <p style={{ fontSize: 12, color: 'var(--muted)' }}>
                Patients who opted out of SMS or Email notifications will be safely marked as <code>SKIPPED</code> with audit log reasons.
              </p>
            </div>
            <div className="dialog-actions">
              <button type="button" onClick={() => setConfirmNotifyOpen(false)}>Cancel</button>
              <button className="primary-button" disabled={dispatchingCustomers || selectedForSend.length === 0} onClick={() => void handleCustomerNotifySubmit()}>
                {dispatchingCustomers ? 'Sending alerts…' : `Send to ${selectedForSend.length} Customer${selectedForSend.length !== 1 ? 's' : ''}`}
              </button>
            </div>
          </Modal>
          );
        })()}
      </div>
    )}

    {/* ======================================================= */}
    {/* TAB 4: EXPIRY ALERTS */}
    {/* ======================================================= */}
    {tab === 'expiry' && (
      <section className="table-panel">
        <div className="dialog-head" style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)' }}>
          <div>
            <span className="eyebrow">Proactive Health Safety</span>
            <h2>Near-Expiry & Expired Stock Patient Alerts</h2>
          </div>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Batch</th>
                <th>Medicine</th>
                <th>Expiry Date</th>
                <th>Days Remaining</th>
                <th>Stock Left</th>
                <th>Supplier</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {expiringBatches.length ? expiringBatches.map((b, i) => {
                const days = numberValue(b, 'DAYS_REMAINING');
                const batchId = numberValue(b, 'BATCH_ID');
                const bNum = stringValue(b, 'BATCH_NUMBER');
                return (
                  <tr key={i}>
                    <td><strong>{bNum}</strong></td>
                    <td>{stringValue(b, 'MEDICINE_NAME')}</td>
                    <td>{formatDate(value(b, 'EXPIRY_DATE'))}</td>
                    <td>
                      <span style={{ color: days < 0 ? '#ae463d' : '#b58105', fontWeight: 700 }}>
                        {days < 0 ? `${Math.abs(days)}d expired` : `${days}d left`}
                      </span>
                    </td>
                    <td>{numberValue(b, 'QUANTITY_AVAILABLE')} units</td>
                    <td>{stringValue(b, 'SUPPLIER_NAME')}</td>
                    <td>
                      <button
                        className="table-action"
                        onClick={() => handleBatchExpiryAlert(batchId, bNum)}
                      >
                        <Clock3 size={13} style={{ marginRight: 4 }} />Alert Customers
                      </button>
                    </td>
                  </tr>
                );
              }) : (
                <tr><td className="empty-cell" colSpan={7}>No batches currently expiring within risk windows.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    )}

    {/* ======================================================= */}
    {/* TAB 5: OUTBOX / HISTORY */}
    {/* ======================================================= */}
    {tab === 'outbox' && (
      <>
        <div className="filter-bar">
          <div className="filter-item">
            <span>Direction</span>
            <select className="filter-select" value={outboxDirection} onChange={e => setOutboxDirection(e.target.value)}>
              <option value="ALL">All Directions</option>
              <option value="SUPPLIER_TO_SHOP">Supplier $\rightarrow$ Shop</option>
              <option value="SHOP_TO_CUSTOMER">Shop $\rightarrow$ Customer</option>
              <option value="SHOP_TO_SUPPLIER">Shop $\rightarrow$ Supplier</option>
            </select>
          </div>
          <div className="filter-item">
            <span>Channel</span>
            <select className="filter-select" value={outboxChannel} onChange={e => setOutboxChannel(e.target.value)}>
              <option value="ALL">All Channels</option>
              <option value="EMAIL">Email</option>
              <option value="SMS">SMS</option>
            </select>
          </div>
          <div className="filter-item">
            <span>Status</span>
            <select className="filter-select" value={outboxStatus} onChange={e => setOutboxStatus(e.target.value)}>
              <option value="ALL">All Statuses</option>
              <option value="SENT">Sent</option>
              <option value="QUEUED">Queued</option>
              <option value="FAILED">Failed</option>
              <option value="SKIPPED">Skipped</option>
              <option value="ACKNOWLEDGED">Acknowledged</option>
            </select>
          </div>
        </div>

        <section className="table-panel">
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Direction</th>
                  <th>Recipient</th>
                  <th>Channel</th>
                  <th>Masked Destination</th>
                  <th>Subject / Summary</th>
                  <th>Status</th>
                  <th>Sent At</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDeliveries.length ? filteredDeliveries.map((d, i) => {
                  const status = stringValue(d, 'STATUS');
                  const channel = stringValue(d, 'CHANNEL');
                  const deliveryId = numberValue(d, 'DELIVERY_ID');
                  const errorMsg = stringValue(d, 'ERROR_MESSAGE');
                  return (
                    <tr key={i}>
                      <td>
                        <span className="status-pill neutral">
                          {stringValue(d, 'DIRECTION').replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td>
                        <strong>{stringValue(d, 'RECIPIENT_NAME')}</strong>
                        <div style={{ fontSize: 11, color: 'var(--muted)' }}>{stringValue(d, 'RECIPIENT_TYPE')}</div>
                      </td>
                      <td>
                        <span className={`channel-pill ${channel}`}>{channel}</span>
                      </td>
                      <td><code>{stringValue(d, 'MASKED_DESTINATION') || stringValue(d, 'DESTINATION')}</code></td>
                      <td style={{ maxWidth: 260 }}>
                        <div style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {stringValue(d, 'SUBJECT') || stringValue(d, 'BODY')}
                        </div>
                        {errorMsg && <small style={{ color: '#ef4444' }}>{errorMsg}</small>}
                      </td>
                      <td>
                        <span className={`status-pill ${status === 'SENT' || status === 'ACKNOWLEDGED' ? 'success' : status === 'FAILED' ? 'danger' : 'neutral'}`}>
                          <i />{status}
                        </span>
                      </td>
                      <td>{formatDate(value(d, 'SENT_AT') || value(d, 'CREATED_AT'))}</td>
                      <td>
                        {status === 'FAILED' && (
                          <button
                            className="table-action"
                            onClick={() => handleRetryDelivery(deliveryId)}
                          >
                            <RotateCcw size={12} style={{ marginRight: 4 }} />Retry
                          </button>
                        )}
                        {status === 'SENT' && <span className="resolved-label">Delivered</span>}
                        {status === 'SKIPPED' && <span className="resolved-label">Skipped</span>}
                        {status === 'ACKNOWLEDGED' && <span className="resolved-label">Ack'd</span>}
                      </td>
                    </tr>
                  );
                }) : (
                  <tr><td className="empty-cell" colSpan={8}>No delivery logs found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </>
    )}

    {/* ======================================================= */}
    {/* NOTICE DETAIL & DELIVERY TIMELINE MODAL */}
    {/* ======================================================= */}
    {activeNotice && (
      <Modal title={stringValue(activeNotice, 'TITLE')} eyebrow={`Safety Notice #${stringValue(activeNotice, 'NOTICE_ID')}`} onClose={() => setActiveNotice(null)}>
        {loadingDetail ? (
          <div className="state-card"><span className="loader" /><p>Loading timeline…</p></div>
        ) : noticeDetail ? (
          <div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
              <span className={`severity-pill ${stringValue(noticeDetail, 'SEVERITY')}`}>{stringValue(noticeDetail, 'SEVERITY')}</span>
              <span className="status-pill neutral">{stringValue(noticeDetail, 'NOTICE_TYPE').replace(/_/g, ' ')}</span>
              <span className="status-pill success"><i />{stringValue(noticeDetail, 'STATUS')}</span>
            </div>

            <div style={{ background: '#f8fafc', padding: 14, borderRadius: 8, fontSize: 13, marginBottom: 14 }}>
              <strong>Description:</strong>
              <p style={{ margin: '4px 0 10px' }}>{stringValue(noticeDetail, 'MESSAGE')}</p>
              <strong style={{ color: '#b45309' }}>Required Pharmacy Action:</strong>
              <p style={{ margin: '4px 0 0' }}>{stringValue(noticeDetail, 'ACTION_REQUIRED')}</p>
            </div>

            <div className="notice-meta" style={{ marginBottom: 16 }}>
              <span><strong>Medicine:</strong> {stringValue(noticeDetail, 'MEDICINE_NAME')}</span>
              <span><strong>Batch:</strong> {stringValue(noticeDetail, 'BATCH_NUMBER')}</span>
              <span><strong>Supplier:</strong> {stringValue(noticeDetail, 'SUPPLIER_NAME')}</span>
              <span><strong>Issued By:</strong> {stringValue(noticeDetail, 'CREATED_BY')}</span>
            </div>

            {/* Delivery Timeline */}
            <h4 style={{ fontSize: 14, margin: '16px 0 8px' }}>Delivery & Communication Chain</h4>
            <div className="delivery-timeline">
              {noticeDetail.deliveries?.length ? noticeDetail.deliveries.map((del, i) => {
                const dStat = stringValue(del, 'STATUS');
                return (
                  <div key={i} className="delivery-timeline-step">
                    <div className={`delivery-timeline-dot ${dStat}`} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{stringValue(del, 'DIRECTION').replace(/_/g, ' ')} $\rightarrow$ {stringValue(del, 'RECIPIENT_NAME')}</strong>
                      <span className={`status-pill ${dStat === 'SENT' || dStat === 'ACKNOWLEDGED' ? 'success' : dStat === 'FAILED' ? 'danger' : 'neutral'}`} style={{ fontSize: 10 }}>
                        <i />{dStat}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                      Via {stringValue(del, 'CHANNEL')} to <code>{stringValue(del, 'MASKED_DESTINATION')}</code> · {formatDate(value(del, 'SENT_AT') || value(del, 'CREATED_AT'))}
                    </div>
                    {stringValue(del, 'BODY') && (
                      <div className="preview-box" style={{ fontSize: 11, padding: 8, margin: '6px 0 2px' }}>
                        {stringValue(del, 'BODY')}
                      </div>
                    )}
                  </div>
                );
              }) : (
                <p style={{ fontSize: 12, color: 'var(--muted)' }}>No transmission records yet.</p>
              )}
            </div>

            <div className="dialog-actions" style={{ padding: '16px 0 0' }}>
              <button type="button" onClick={() => setActiveNotice(null)}>Close</button>
              {stringValue(noticeDetail, 'STATUS') === 'OPEN' && (
                <>
                  <button
                    type="button"
                    className="primary-button"
                    style={{ background: '#2563eb' }}
                    onClick={() => {
                      setAckModalNotice(noticeDetail);
                      setAckModalOpen(true);
                    }}
                  >
                    Acknowledge Notice
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => {
                      setSelectedNoticeForCust(stringValue(noticeDetail, 'NOTICE_ID'));
                      setActiveNotice(null);
                      setTab('customers');
                    }}
                  >
                    <Send size={14} />Forward to Customers
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => handleCloseNotice(numberValue(noticeDetail, 'NOTICE_ID'))}
                  >
                    Close Notice
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </Modal>
    )}

    {/* ACKNOWLEDGE MODAL */}
    {ackModalOpen && ackModalNotice && (
      <Modal title="Acknowledge Safety Notice" eyebrow="Pharmacy Response" onClose={() => setAckModalOpen(false)}>
        <div style={{ fontSize: 13, lineHeight: 1.6 }}>
          <p>
            Send formal regulatory acknowledgement to <strong>{stringValue(ackModalNotice, 'SUPPLIER_NAME')}</strong> confirming that safety measures for batch <strong>{stringValue(ackModalNotice, 'BATCH_NUMBER')}</strong> are in place.
          </p>
          <label style={{ display: 'block', marginTop: 12 }}>
            <span>Status Update / Quarantine Message to Supplier *</span>
            <textarea
              required
              rows={3}
              value={ackReplyText}
              onChange={e => setAckReplyText(e.target.value)}
              style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--line)' }}
            />
          </label>
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={() => setAckModalOpen(false)}>Cancel</button>
          <button className="primary-button" disabled={submittingAck} onClick={handleAcknowledge}>
            {submittingAck ? 'Acknowledging…' : 'Confirm Acknowledgement'}
          </button>
        </div>
      </Modal>
    )}

    {/* SHOP SETTINGS MODAL */}
    {shopSettingsOpen && (
      <Modal title="Shop Settings" eyebrow="Dispensary Contact Details" onClose={() => setShopSettingsOpen(false)}>
        <form onSubmit={async e => {
          e.preventDefault();
          try {
            setSavingShop(true);
            await api('/shop-settings', {
              method: 'PUT',
              body: JSON.stringify({ store_name: shopName, email: shopEmail, phone: shopPhone })
            });
            notify('Shop settings saved', 'success');
            setShopSettingsOpen(false);
            onRefresh();
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Failed to save shop settings', 'error');
          } finally {
            setSavingShop(false);
          }
        }}>
          <div style={{ display: 'grid', gap: 12 }}>
            <label>
              <span>Shop Name</span>
              <input value={shopName} onChange={e => setShopName(e.target.value)} required />
            </label>
            <label>
              <span>Shop Email (for purchase &amp; expiry summary emails) *</span>
              <input type="email" className={shopEmailTouched && getEmailError(shopEmail, true) ? 'input-invalid' : ''} maxLength={254} value={shopEmail} onChange={e => setShopEmail(e.target.value)} onBlur={() => setShopEmailTouched(true)} placeholder="owner@pharmacy.com" required />
              {shopEmailTouched && getEmailError(shopEmail, true) && <span className="field-error-text">{getEmailError(shopEmail, true)}</span>}
            </label>
            <label>
              <span>Shop Phone</span>
              <div className={`phone-input-wrap${shopPhoneTouched && getPhoneError(shopPhone, false) ? ' input-invalid' : ''}`}>
                <span className="phone-prefix">+91</span>
                <input type="tel" inputMode="numeric" maxLength={14} value={shopPhone} onChange={e => { const s = sanitizePhoneInput(e.target.value); setShopPhone(s); }} onBlur={() => setShopPhoneTouched(true)} placeholder="98765 43210" />
              </div>
              {shopPhoneTouched && getPhoneError(shopPhone, false) && <span className="field-error-text">{getPhoneError(shopPhone, false)}</span>}
            </label>
          </div>
          <div className="dialog-actions" style={{ marginTop: 16 }}>
            <button type="button" onClick={() => setShopSettingsOpen(false)}>Cancel</button>
            <button type="submit" className="primary-button" disabled={savingShop || !!(getEmailError(shopEmail, true) || getPhoneError(shopPhone, false))}>{savingShop ? 'Saving…' : 'Save Settings'}</button>
          </div>
        </form>
      </Modal>
    )}

    {/* TEST EMAIL MODAL */}
    {testEmailOpen && (
      <Modal title="Send Test Email" eyebrow="SMTP Verification" onClose={() => setTestEmailOpen(false)}>
        <form onSubmit={async e => {
          e.preventDefault();
          try {
            setSendingTestEmail(true);
            const res = await api<{ success: boolean; message: string; error?: string }>('/notify-config/test-email', {
              method: 'POST',
              body: JSON.stringify({ to: testEmailTo })
            });
            notify(res.message || (res.success ? 'Test email sent' : 'Test email failed'), res.success ? 'success' : 'error');
            setTestEmailOpen(false);
            void loadNotices();
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Failed to send test email', 'error');
          } finally {
            setSendingTestEmail(false);
          }
        }}>
          <label>
            <span>Recipient Email Address *</span>
            <input type="email" value={testEmailTo} onChange={e => setTestEmailTo(e.target.value)} placeholder="you@example.com" required />
          </label>
          <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>
            Sends a live verification email using the SMTP credentials in <code>backend/.env</code> and logs the attempt in the Outbox.
          </p>
          <div className="dialog-actions" style={{ marginTop: 16 }}>
            <button type="button" onClick={() => setTestEmailOpen(false)}>Cancel</button>
            <button type="submit" className="primary-button" disabled={sendingTestEmail}>{sendingTestEmail ? 'Sending…' : 'Send Test Email'}</button>
          </div>
        </form>
      </Modal>
    )}
  </>;
}

/* ---- TASK 3: Customer Detail Page ---- */
function CustomerDetailPage({ customerId, customerName, goBack }: { customerId: number; customerName: string; goBack: () => void }) {
  const [history, setHistory] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    (async () => {
      try {
        setLoading(true);
        const data = await api<Row[]>(`/customers/${customerId}/history`);
        setHistory(data);
      } catch { /* ignore */ }
      finally { setLoading(false); }
    })();
  }, [customerId]);

  const totalSpent = useMemo(() => history.reduce((s, r) => s + numberValue(r, 'SUBTOTAL'), 0), [history]);

  return <>
    <section className="page-heading"><div>
      <button className="back-button" onClick={goBack}><ArrowRight size={15} style={{ transform: 'rotate(180deg)' }} /> Back to Sales</button>
      <span className="eyebrow">Customer history</span><h1><User size={28} /> {customerName}</h1>
      <p>Total spent: <strong>{money(totalSpent)}</strong> across {history.length} purchase line{history.length === 1 ? '' : 's'}</p>
    </div></section>
    {loading ? <LoadingState /> :
    <section className="table-panel"><div className="table-scroll"><table><thead><tr>
      <th>Medicine</th><th>Batch</th><th>Quantity</th><th>Price</th><th>Total</th><th>Date</th><th>Payment</th>
    </tr></thead><tbody>
      {history.length ? history.map((r, i) => <tr key={i}>
        <td><strong>{stringValue(r, 'MEDICINE_NAME')}</strong><br /><small>{stringValue(r, 'GENERIC_NAME')}</small></td>
        <td>{stringValue(r, 'BATCH_NUMBER')}</td>
        <td>{numberValue(r, 'QUANTITY')}</td>
        <td>{money(value(r, 'UNIT_PRICE'))}</td>
        <td>{money(value(r, 'SUBTOTAL'))}</td>
        <td>{formatDate(value(r, 'SALE_DATE'))}</td>
        <td>{stringValue(r, 'PAYMENT_METHOD')}</td>
      </tr>) : <tr><td className="empty-cell" colSpan={7}>No purchase history.</td></tr>}
    </tbody></table></div></section>}
  </>;
}

/* ---- Activity / Audit Log Page ---- */
function ActivityPage({ data, search, onRefresh }: { data: Dataset; search: string; onRefresh: () => void }) {
  const [tableFilter, setTableFilter] = useState('ALL');
  const [actionFilter, setActionFilter] = useState('ALL');

  const filteredLogs = useMemo(() => {
    return data.auditLogs.filter(row => {
      const table = stringValue(row, 'TABLE_NAME');
      const action = stringValue(row, 'ACTION');
      if (tableFilter !== 'ALL' && table !== tableFilter) return false;
      if (actionFilter !== 'ALL' && action !== actionFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        stringValue(row, 'ENTITY_NAME').toLowerCase().includes(q) ||
        table.toLowerCase().includes(q) ||
        action.toLowerCase().includes(q) ||
        stringValue(row, 'RECORD_ID').toLowerCase().includes(q) ||
        stringValue(row, 'NEW_VALUE').toLowerCase().includes(q) ||
        stringValue(row, 'OLD_VALUE').toLowerCase().includes(q)
      );
    });
  }, [data.auditLogs, tableFilter, actionFilter, search]);

  return <>
    <section className="page-heading">
      <div>
        <span className="eyebrow">Audit & Compliance</span>
        <h1>System activity ledger</h1>
        <p>Immutable audit trail tracking every insert, update, and deletion across stock, sales, and purchases via database triggers.</p>
      </div>
      <button className="secondary-button" onClick={onRefresh}><RefreshCw size={16} />Refresh logs</button>
    </section>

    <div className="filter-bar">
      <label className="filter-item">
        <span>Table:</span>
        <select className="filter-select" value={tableFilter} onChange={e => setTableFilter(e.target.value)}>
          <option value="ALL">All Tables</option>
          <option value="medicine_batch">Stock & Batches</option>
          <option value="sale">Sales Ledger</option>
          <option value="purchase">Purchases</option>
        </select>
      </label>

      <label className="filter-item">
        <span>Action:</span>
        <select className="filter-select" value={actionFilter} onChange={e => setActionFilter(e.target.value)}>
          <option value="ALL">All Actions</option>
          <option value="INSERT">INSERT</option>
          <option value="UPDATE">UPDATE</option>
          <option value="DELETE">DELETE</option>
        </select>
      </label>
    </div>

    <section className="table-panel">
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Timestamp</th>
              <th>Entity</th>
              <th>Action</th>
              <th>Record ID</th>
              <th>Changes / Values</th>
            </tr>
          </thead>
          <tbody>
            {filteredLogs.length ? (
              filteredLogs.map(log => {
                const action = stringValue(log, 'ACTION');
                const pillClass = action === 'INSERT' ? 'success' : action === 'UPDATE' ? 'warning' : 'danger';
                return (
                  <tr key={stringValue(log, 'ID')}>
                    <td>#{stringValue(log, 'ID')}</td>
                    <td>{stringValue(log, 'CHANGED_AT')}</td>
                    <td><strong>{stringValue(log, 'ENTITY_NAME') || stringValue(log, 'TABLE_NAME')}</strong></td>
                    <td><span className={`status-pill ${pillClass}`}><i />{action}</span></td>
                    <td>#{stringValue(log, 'RECORD_ID')}</td>
                    <td><AuditDetails oldValue={value(log, 'OLD_VALUE')} newValue={value(log, 'NEW_VALUE')} action={action} /></td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td className="empty-cell" colSpan={6}>
                  {search ? 'No audit records match your search.' : 'No audit entries found.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-foot">
        <span>{filteredLogs.length} audit event{filteredLogs.length === 1 ? '' : 's'}</span>
        <span>Enforced by database triggers</span>
      </div>
    </section>
  </>;
}

/* ---- Phase 5: GST Invoice Modal ---- */
type InvoiceData = {
  invoice_number: string; sale_id: number; sale_date: string;
  store_name: string; store_address: string; store_gstin: string;
  shopkeeper_name: string; customer_name: string; customer_phone: string; customer_email: string;
  doctor_name: string; prescription_number: string;
  line_items: Row[];
  totals: { taxable: number; cgst: number; sgst: number; grand: number };
};

function GstInvoiceModal({ saleId, onClose }: { saleId: number; onClose: () => void }) {
  const [invoice, setInvoice] = useState<InvoiceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true); setError('');
    api<InvoiceData>(`/sales/${saleId}/invoice`)
      .then(setInvoice)
      .catch(err => setError(err instanceof Error ? err.message : 'Failed to load invoice'))
      .finally(() => setLoading(false));
  }, [saleId]);

  const printInvoice = () => {
    const printArea = document.getElementById('gst-invoice-print');
    if (!printArea) return;
    const win = window.open('', '_blank', 'width=800,height=600');
    if (!win) return;
    win.document.write(`<html><head><title>GST Invoice ${invoice?.invoice_number || ''}</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; padding: 24px; color: #1a1a2e; }
        table { width: 100%; border-collapse: collapse; margin: 12px 0; }
        th, td { border: 1px solid #d1d5db; padding: 6px 10px; text-align: left; font-size: 13px; }
        th { background: #f3f4f6; font-weight: 600; }
        .inv-header { display: flex; justify-content: space-between; border-bottom: 2px solid #1a1a2e; padding-bottom: 12px; margin-bottom: 12px; }
        .inv-header h2 { margin: 0; font-size: 20px; }
        .inv-meta { font-size: 13px; line-height: 1.6; }
        .inv-meta strong { font-weight: 600; }
        .totals-row td { font-weight: 700; border-top: 2px solid #1a1a2e; }
        .rx-info { background: #fff7ed; border: 1px solid #fed7aa; border-radius: 6px; padding: 8px 12px; margin: 8px 0; font-size: 13px; }
        .text-right { text-align: right; }
        @media print { body { padding: 0; } }
      </style></head><body>${printArea.innerHTML}</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => { win.print(); win.close(); }, 400);
  };

  return <Modal title="GST Tax Invoice" eyebrow="Billing" onClose={onClose}>
    {loading && <div style={{ textAlign: 'center', padding: 32 }}><span className="loader" /></div>}
    {error && <div className="form-error"><AlertTriangle size={16} />{error}</div>}
    {invoice && <div>
      <div id="gst-invoice-print">
        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '2px solid #1a1a2e', paddingBottom: 12, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20 }}>{invoice.store_name}</h2>
            {invoice.store_address && <div style={{ fontSize: 13, color: '#6b7280' }}>{invoice.store_address}</div>}
            {invoice.store_gstin && <div style={{ fontSize: 13 }}><strong>GSTIN:</strong> {invoice.store_gstin}</div>}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>TAX INVOICE</div>
            <div style={{ fontSize: 13 }}><strong>No:</strong> {invoice.invoice_number}</div>
            <div style={{ fontSize: 13 }}><strong>Date:</strong> {formatDate(invoice.sale_date)}</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, lineHeight: 1.6, marginBottom: 8 }}>
          <div>
            <div><strong>Bill To:</strong> {invoice.customer_name}</div>
            {invoice.customer_phone && <div><strong>Phone:</strong> {formatPhone(invoice.customer_phone)}</div>}
            {invoice.customer_email && <div><strong>Email:</strong> {invoice.customer_email}</div>}
          </div>
          <div style={{ textAlign: 'right' }}>
            {invoice.shopkeeper_name && <div><strong>Dispensed by:</strong> {invoice.shopkeeper_name}</div>}
          </div>
        </div>

        {(invoice.doctor_name || invoice.prescription_number) && (
          <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 6, padding: '8px 12px', margin: '8px 0', fontSize: 13 }}>
            <Shield size={14} style={{ verticalAlign: -2, marginRight: 4, color: '#c2410c' }} />
            <strong>Prescription:</strong> Dr. {invoice.doctor_name}
            {invoice.prescription_number && <> — Rx# {invoice.prescription_number}</>}
          </div>
        )}

        <table style={{ width: '100%', borderCollapse: 'collapse', margin: '12px 0', fontSize: 13 }}>
          <thead>
            <tr style={{ background: '#f3f4f6' }}>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px' }}>Sr</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px' }}>Medicine</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px' }}>Batch</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px' }}>Expiry</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>Qty</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>Rate</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>Taxable</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>CGST</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>SGST</th>
              <th style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>Total</th>
            </tr>
          </thead>
          <tbody>
            {invoice.line_items.map((li, i) => (
              <tr key={i}>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px' }}>{i + 1}</td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px' }}>
                  {stringValue(li, 'MEDICINE_NAME')}
                  <div style={{ fontSize: 11, color: '#6b7280' }}>{stringValue(li, 'GENERIC_NAME')} {stringValue(li, 'STRENGTH')}</div>
                </td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px' }}>{stringValue(li, 'BATCH_NUMBER')}</td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px' }}>{formatDate(value(li, 'EXPIRY_DATE'))}</td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>{numberValue(li, 'QUANTITY')}</td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>{money(value(li, 'UNIT_PRICE'))}</td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>{money(value(li, 'TAXABLE_AMOUNT'))}</td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>
                  {money(value(li, 'CGST_AMOUNT'))}
                  <div style={{ fontSize: 10, color: '#6b7280' }}>@{(numberValue(li, 'GST_PERCENT') / 2).toFixed(1)}%</div>
                </td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>
                  {money(value(li, 'SGST_AMOUNT'))}
                  <div style={{ fontSize: 10, color: '#6b7280' }}>@{(numberValue(li, 'GST_PERCENT') / 2).toFixed(1)}%</div>
                </td>
                <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right', fontWeight: 600 }}>{money(value(li, 'LINE_TOTAL'))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr style={{ fontWeight: 700, borderTop: '2px solid #1a1a2e' }}>
              <td colSpan={6} style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>Totals</td>
              <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>{money(invoice.totals.taxable)}</td>
              <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>{money(invoice.totals.cgst)}</td>
              <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right' }}>{money(invoice.totals.sgst)}</td>
              <td style={{ border: '1px solid #d1d5db', padding: '6px 10px', textAlign: 'right', fontSize: 15 }}>{money(invoice.totals.grand)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="dialog-actions">
        <button type="button" onClick={onClose}>Close</button>
        <button className="primary-button" onClick={printInvoice}><Printer size={16} />Print Invoice</button>
      </div>
    </div>}
  </Modal>;
}

function AuditDetails({ oldValue, newValue, action }: { oldValue: unknown; newValue: unknown; action: string }) {
  const parse = (v: unknown) => {
    if (!v) return null;
    try {
      return typeof v === 'string' ? JSON.parse(v) : v;
    } catch {
      return v;
    }
  };

  const oldObj = parse(oldValue);
  const newObj = parse(newValue);

  if (action === 'INSERT' && newObj && typeof newObj === 'object') {
    return (
      <div className="audit-val-row">
        {Object.entries(newObj).map(([k, v]) => (
          <span key={k} className="audit-val-tag"><strong>{k}:</strong> {String(v)}</span>
        ))}
      </div>
    );
  }

  if (action === 'UPDATE' && oldObj && newObj && typeof oldObj === 'object' && typeof newObj === 'object') {
    const changedKeys = Object.keys(newObj as object).filter(k => String((oldObj as Record<string, unknown>)[k]) !== String((newObj as Record<string, unknown>)[k]));
    if (changedKeys.length === 0) return <span className="audit-val-tag">No field differences</span>;
    return (
      <div className="audit-val-row">
        {changedKeys.map(k => (
          <span key={k} className="audit-val-tag">
            <strong>{k}:</strong> {String((oldObj as Record<string, unknown>)[k])} → <span style={{ color: '#24664d', fontWeight: 700 }}>{String((newObj as Record<string, unknown>)[k])}</span>
          </span>
        ))}
      </div>
    );
  }

  if (action === 'DELETE' && oldObj && typeof oldObj === 'object') {
    return (
      <div className="audit-val-row">
        <span style={{ color: '#9e443c', fontWeight: 600 }}>Deleted:</span>
        {Object.entries(oldObj).map(([k, v]) => (
          <span key={k} className="audit-val-tag">{k}: {String(v)}</span>
        ))}
      </div>
    );
  }

  return <span className="audit-value-box">{String(newValue || oldValue || '—')}</span>;
}
