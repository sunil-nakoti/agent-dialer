import React, { useState, useEffect, useCallback } from "react";
import { PhoneIncoming, Save, RefreshCw, Search } from "lucide-react";
import AgentSimulatorCampaignSelector from "@/components/AgentSimulatorCampaignSelector";
import apiClient from "../../utils/apiClient";
import { toast } from "react-toastify";

// ── Number-type badge ─────────────────────────────────────────────────────────
function SourceBadge({ type }) {
  const cfg = {
    twilio:  { label: "Twilio",  color: "#e53e3e", bg: "rgba(229,62,62,0.12)" },
    bulkvs:  { label: "BulkVS",  color: "#3182ce", bg: "rgba(49,130,206,0.12)" },
    plivo:   { label: "Plivo",   color: "#047857", bg: "rgba(16,185,129,0.12)" },
    telnyx:  { label: "Telnyx",  color: "#7c3aed", bg: "rgba(124,58,237,0.12)" },
    unknown: { label: "Unknown", color: "#718096", bg: "rgba(113,128,150,0.12)" },
  };
  const { label, color, bg } = cfg[type] || cfg.unknown;
  return (
    <span style={{
      fontSize: 11, fontWeight: 700, letterSpacing: ".5px",
      color, background: bg, border: `1px solid ${color}30`,
      padding: "2px 8px", borderRadius: 20,
    }}>{label}</span>
  );
}

// ── Status badge ──────────────────────────────────────────────────────────────
function StatusBadge({ status }) {
  const map = {
    completed: "success", forwarded: "info", "no-setting": "secondary",
    inactive: "secondary", failed: "danger", "no-answer": "warning",
    busy: "warning", canceled: "secondary",
  };
  return <span className={`badge bg-${map[status] || "secondary"}`}>{status}</span>;
}

// ── Format seconds ────────────────────────────────────────────────────────────
const fmtDuration = (s) => {
  if (!s) return "—";
  const m = Math.floor(s / 60), sec = s % 60;
  return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
};

export default function InboundCalls() {
  const [settings, setSettings]       = useState([]);
  const [logs, setLogs]               = useState([]);
  const [twilioNumbers, setTwilioNumbers] = useState([]);
  const [loading, setLoading]         = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [page, setPage]               = useState(1);
  const [totalPages, setTotalPages]   = useState(1);
  const [totalLogs, setTotalLogs]     = useState(0);

  // Filters
  const [search, setSearch]           = useState("");
  const [filterType, setFilterType]   = useState("all");  // all | twilio | bulkvs

  useEffect(() => {
    fetchSettings();
    fetchTwilioNumbers();
    fetchLogs(1);
  }, []);

  const fetchSettings = async () => {
    try {
      setLoading(true);
      const res = await apiClient.get("/api/inbound/settings");
      setSettings(res.data.settings || []);
    } catch {
      toast.error("Failed to load inbound settings");
    } finally {
      setLoading(false);
    }
  };

  const fetchTwilioNumbers = async () => {
    try {
      const [twRes, plRes] = await Promise.all([
        apiClient.get("/api/twilio/purchased").catch(() => ({ data: { numbers: [] } })),
        apiClient.get("/api/plivo-numbers").catch(() => ({ data: { numbers: [] } })),
      ]);
      const tw = twRes.data.numbers || twRes.data || [];
      const pl = plRes.data.numbers || [];
      const combined = [
        ...(Array.isArray(tw) ? tw : []),
        ...(Array.isArray(pl) ? pl : []),
      ];
      setTwilioNumbers(combined);
    } catch { /* silent */ }
  };

  const fetchLogs = useCallback(async (pageNum, searchVal, typeVal) => {
    try {
      setLogsLoading(true);
      const s = searchVal !== undefined ? searchVal : search;
      const t = typeVal  !== undefined ? typeVal  : filterType;
      const params = new URLSearchParams({ page: pageNum, limit: 20 });
      if (s) params.set("search", s);
      if (t && t !== "all") params.set("numberType", t);

      const res = await apiClient.get(`/api/inbound/logs?${params.toString()}`);
      setLogs(res.data.logs || []);
      setTotalPages(res.data.totalPages || 1);
      setTotalLogs(res.data.total || 0);
      setPage(pageNum);
    } catch {
      toast.error("Failed to load inbound call logs");
    } finally {
      setLogsLoading(false);
    }
  }, [search, filterType]);

  const handleSaveSetting = async (twilioNumber, forwardTo, isActive, agentSimEnabled, agentSimAgentId) => {
    // [Hydrogen 4] Allow saving if AI Agent is enabled & selected, even if forwardTo is blank
    // if (!forwardTo) {
    //   toast.warn(`Please enter a forward-to number for ${twilioNumber}`);
    //   return;
    // }
    if (!forwardTo && !(agentSimEnabled && agentSimAgentId)) {
      toast.warn(`Please enter a forward-to number or enable an AI Agent for ${twilioNumber}`);
      return;
    }
    try {
      await apiClient.post("/api/inbound/settings", { twilioNumber, forwardTo, isActive, agentSimEnabled: agentSimEnabled || false, agentSimAgentId: agentSimAgentId || "" });
      toast.success(`Forwarding updated for ${twilioNumber}`);
      fetchSettings();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to save setting");
    }
  };

  const getSettingForNumber = (num) =>
    settings.find((s) => s.twilioNumber === num) || { forwardTo: "", isActive: true };

  const handleSearch = (e) => {
    const val = e.target.value;
    setSearch(val);
    fetchLogs(1, val, filterType);
  };

  const handleTypeFilter = (val) => {
    setFilterType(val);
    fetchLogs(1, search, val);
  };

  return (
    <div className="container-fluid pt-4">
      {/* ── Page header ── */}
      <div className="d-flex align-items-center mb-4">
        <PhoneIncoming className="me-2" size={24} />
        <div>
          <h3 className="mb-0">Inbound Call Handling</h3>
          <small className="text-muted">Twilio, Plivo &amp; BulkVS numbers — combined view</small>
        </div>
      </div>

      <div className="row">
        {/* ── Left: Forwarding settings ── */}
        <div className="col-lg-4 mb-4">
          <div className="card shadow-sm h-100">
            <div className="card-header bg-white py-3">
              <h5 className="mb-0">Forwarding Configuration</h5>
              <small className="text-muted">Configure where calls to your Twilio or Plivo numbers ring.</small>
            </div>
            <div className="card-body">
              {loading && <div className="text-center py-4"><span className="spinner-border text-primary" /></div>}
              {!loading && twilioNumbers.length === 0 && (
                <div className="alert alert-warning">No Twilio or Plivo numbers found.</div>
              )}
              {!loading && twilioNumbers.map((tNum) => (
                <SettingItem
                  key={tNum.phoneNumber}
                  tNum={tNum}
                  initialSetting={getSettingForNumber(tNum.phoneNumber)}
                  onSave={handleSaveSetting}
                />
              ))}
            </div>
          </div>
        </div>

        {/* ── Right: Combined call log ── */}
        <div className="col-lg-8 mb-4">
          <div className="card shadow-sm">
            {/* Header */}
            <div className="card-header bg-white py-3">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <div>
                  <h5 className="mb-0">All Inbound Call Logs</h5>
                  <small className="text-muted">
                    Twilio + Plivo + BulkVS — {totalLogs.toLocaleString()} total, newest first
                  </small>
                </div>
                <button className="btn btn-sm btn-outline-secondary" onClick={() => fetchLogs(1)}>
                  <RefreshCw size={16} />
                </button>
              </div>

              {/* Filters row */}
              <div className="d-flex gap-2 flex-wrap">
                {/* Search */}
                <div className="input-group input-group-sm" style={{ maxWidth: 260 }}>
                  <span className="input-group-text"><Search size={14} /></span>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Search number or caller…"
                    value={search}
                    onChange={handleSearch}
                  />
                </div>

                {/* Source filter */}
                <div className="btn-group btn-group-sm">
                  {[
                    { val: "all",    label: "All" },
                    { val: "twilio", label: "Twilio" },
                    { val: "plivo",  label: "Plivo" },
                    { val: "bulkvs", label: "BulkVS" },
                  ].map(({ val, label }) => (
                    <button
                      key={val}
                      className={`btn btn-${filterType === val ? "primary" : "outline-secondary"}`}
                      onClick={() => handleTypeFilter(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="card-body p-0">
              {logsLoading && <div className="text-center py-4"><span className="spinner-border text-primary" /></div>}

              {!logsLoading && logs.length === 0 && (
                <div className="text-center py-5 text-muted">No inbound calls found.</div>
              )}

              {!logsLoading && logs.length > 0 && (
                <div className="table-responsive">
                  <table className="table table-hover mb-0 align-middle" style={{ fontSize: 13 }}>
                    <thead className="table-light">
                      <tr>
                        <th>Date / Time</th>
                        <th>Caller</th>
                        <th>Called Number</th>
                        <th>Source</th>
                        <th>Forwarded To</th>
                        <th>Status</th>
                        <th>Duration</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logs.map((log) => (
                        <tr key={log._id}>
                          <td style={{ whiteSpace: "nowrap", color: "#555" }}>
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                          <td><strong>{log.from}</strong></td>
                          <td>{log.to}</td>
                          <td><SourceBadge type={log.numberType || "unknown"} /></td>
                          <td>{log.forwardedTo || <span className="text-muted">—</span>}</td>
                          <td><StatusBadge status={log.status} /></td>
                          <td>{fmtDuration(log.duration)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="card-footer bg-white border-top-0 py-3">
                <ul className="pagination justify-content-center mb-0 pagination-sm">
                  <li className={`page-item ${page === 1 ? "disabled" : ""}`}>
                    <button className="page-link" onClick={() => fetchLogs(page - 1)}>← Prev</button>
                  </li>
                  <li className="page-item disabled">
                    <span className="page-link">Page {page} of {totalPages}</span>
                  </li>
                  <li className={`page-item ${page === totalPages ? "disabled" : ""}`}>
                    <button className="page-link" onClick={() => fetchLogs(page + 1)}>Next →</button>
                  </li>
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── SettingItem sub-component ─────────────────────────────────────────────────
function SettingItem({ tNum, initialSetting, onSave }) {
  const [forwardNumber, setForwardNumber]       = useState(initialSetting.forwardTo);
  const [isActive, setIsActive]                 = useState(initialSetting.isActive);
  const [agentSimEnabled, setAgentSimEnabled]   = useState(initialSetting.agentSimEnabled || false);
  const [agentSimAgentId, setAgentSimAgentId]   = useState(initialSetting.agentSimAgentId || "");

  useEffect(() => {
    setForwardNumber(initialSetting.forwardTo);
    setIsActive(initialSetting.isActive);
    setAgentSimEnabled(initialSetting.agentSimEnabled || false);
    setAgentSimAgentId(initialSetting.agentSimAgentId || "");
  }, [initialSetting]);

  return (
    <div className="mb-4 p-3 border rounded bg-light">
      <div className="d-flex justify-content-between align-items-center mb-2">
        <strong>{tNum.phoneNumber}</strong>
        <div className="form-check form-switch ps-0 d-flex align-items-center gap-2">
          <label className="mb-0 small text-muted">Active</label>
          <input
            className="form-check-input ms-1"
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
        </div>
      </div>
      <div className="d-flex gap-2">
        <input
          type="text"
          className="form-control"
          placeholder="Forward to (e.g. +12345678900)"
          value={forwardNumber}
          onChange={(e) => setForwardNumber(e.target.value)}
        />
        <button
          className="btn btn-primary d-flex align-items-center"
          onClick={() => onSave(tNum.phoneNumber, forwardNumber, isActive, agentSimEnabled, agentSimAgentId)}
        >
          <Save size={16} className="me-1" /> Save
        </button>
      </div>
      {/* AI Agent Simulator */}
      <div className="mt-3">
        <AgentSimulatorCampaignSelector
          agentSimEnabled={agentSimEnabled}
          agentSimAgentId={agentSimAgentId}
          onChange={(vals) => {
            setAgentSimEnabled(vals.agentSimEnabled);
            setAgentSimAgentId(vals.agentSimAgentId);
          }}
        />
      </div>
    </div>
  );
}
