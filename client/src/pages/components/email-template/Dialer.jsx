import { useState, useEffect, useCallback } from "react";
import { Clock, Phone, Users, XCircle } from "lucide-react";
import apiClient from "../../../utils/apiClient";
import { toast } from "react-toastify";
import "@/css/AutoDialer.css";
import { useNavigate } from "react-router-dom";
import AgentSimulatorCampaignSelector from "@/components/AgentSimulatorCampaignSelector";
import CountryPrefixSelect from "../../../components/CountryPrefixSelect";

// Assume you have a way to get the current user's role and ID.
const getCurrentUser = () => {
  const user = JSON.parse(localStorage.getItem('user'));
  return user || { role: 'agent', _id: 'sampleAgentId123', firstName: 'Logged', lastName: 'Agent' };
};

export default function AutoDialer() {
  const [callsPerMinute, setCallsPerMinute] = useState(10);
  const [campaigns, setCampaigns] = useState([]);
  const [contactGroups, setContactGroups] = useState([]);
  const [allTwilioNumbers, setAllTwilioNumbers] = useState([]);
  const [allBulkvsNumbers, setAllBulkvsNumbers] = useState([]); // BulkVS active caller IDs
  const [allTelnyxNumbers, setAllTelnyxNumbers] = useState([]); // Telnyx caller IDs
  const [allPlivoNumbers, setAllPlivoNumbers] = useState([]);   // Plivo caller IDs
  const [selectedCallerIds, setSelectedCallerIds] = useState([]); // Array for selected caller IDs
  const [agents, setAgents] = useState([]);
  const [newCampaign, setNewCampaign] = useState({
    name: "",
    contactGroup: "",
    callerIds: [],
    assignedAgentId: "auto",
    connectMode: "ivr",
    agentConnectMode: "assigned",
    callsPerMinute: 10,
    voicemailUrl: "",
    pressOneForwardTo: "",
    pressOneLabel: "our agent",

    agentSimEnabled: false,
    agentSimAgentId: "",
    defaultCountryCode: "auto", // [Hydrogen 4] 'auto' uses Contact's uploaded prefix (fallback +1), or force '+1' / '+91' / custom
  });
  const [rangeFrom, setRangeFrom] = useState(1);
  const [rangeTo, setRangeTo] = useState(100);
  const [uploadingMP3, setUploadingMP3] = useState(false);
  const [stats, setStats] = useState({
    activeCalls: 0,
    connectedAgents: 0,
    avgCallDuration: "0:00",
    failedCalls: 0,
    activeCampaigns: 0,
    totalCallsToday: 0,
    successRate: "0.0%",
    callsPerMinute: 0,
    complianceScore: 100,
  });
  const [loading, setLoading] = useState(false);
  const [isCreatingCampaign, setIsCreatingCampaign] = useState(false);
  const navigate = useNavigate();

  const currentUser = getCurrentUser();
  const isAdmin = currentUser.role === 'admin';
  const currentAgentId = currentUser._id;

  // --- Fetch Data Functions ---
  const fetchCampaigns = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiClient.get(`/api/dialer/campaigns`);
      setCampaigns(response.data.campaigns || []);
    } catch (err) {
      console.error("Error fetching campaigns:", err);
      toast.error("Failed to load campaigns.");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchContactGroups = useCallback(async () => {
    try {
      const response = await apiClient.get(`/api/contacts/groups`);
      const groups = response.data.groups || response.data || [];
      setContactGroups(Array.isArray(groups) ? groups : []);
      if (!groups.length) {
        toast.warn("No contact groups found.");
      }
    } catch (err) {
      console.error("Error fetching contact groups:", err);
      setContactGroups([]);
      toast.error("Failed to load contact groups.");
    }
  }, []);

  const fetchTwilioNumbers = useCallback(async () => {
    try {
      const response = await apiClient.get(`/api/twilio/purchased`);
      const numbers = response.data.numbers || response.data || [];
      setAllTwilioNumbers(Array.isArray(numbers) ? numbers : []);
    } catch (err) {
      console.error("Error fetching Twilio numbers:", err);
      setAllTwilioNumbers([]);
    }
  }, []);

  const fetchBulkvsNumbers = useCallback(async () => {
    try {
      const response = await apiClient.get(`/api/bulkvs-numbers/caller-ids`);
      const callerIds = response.data.callerIds || [];
      setAllBulkvsNumbers(Array.isArray(callerIds) ? callerIds : []);
    } catch (err) {
      console.error("Error fetching BulkVS numbers:", err);
      setAllBulkvsNumbers([]);
    }
  }, []);

  const fetchTelnyxNumbers = useCallback(async () => {
    try {
      const response = await apiClient.get(`/api/telnyx-numbers`);
      const numbers = response.data.numbers || [];
      // Normalise to { phoneNumber } shape
      setAllTelnyxNumbers(Array.isArray(numbers) ? numbers : []);
    } catch (err) {
      console.error("Error fetching Telnyx numbers:", err);
      setAllTelnyxNumbers([]);
    }
  }, []);

  const fetchPlivoNumbers = useCallback(async () => {
    try {
      const response = await apiClient.get(`/api/plivo-numbers`);
      const numbers = response.data.numbers || [];
      setAllPlivoNumbers(Array.isArray(numbers) ? numbers : []);
    } catch (err) {
      console.error("Error fetching Plivo numbers:", err);
      setAllPlivoNumbers([]);
    }
  }, []);

  const fetchAgents = useCallback(async () => {
    try {
      let url = `/api/agents`;
      if (!isAdmin && currentAgentId) {
        url = `/api/agents?agentId=${currentAgentId}`;
      }
      const response = await apiClient.get(url);
      const fetchedAgents = response.data.agents || response.data || [];

      let agentsToDisplay = [];
      if (isAdmin) {
        agentsToDisplay = fetchedAgents;
      } else if (currentAgentId) {
        agentsToDisplay = fetchedAgents.filter(agent => agent._id === currentAgentId);
        if (agentsToDisplay.length > 0) {
          setNewCampaign(prev => ({ ...prev, assignedAgentId: agentsToDisplay[0]._id }));
        }
      }
      setAgents(Array.isArray(agentsToDisplay) ? agentsToDisplay : []);

      if (!agentsToDisplay.length) {
        toast.warn(isAdmin ? "No agents found." : "No agent profile found for your user.");
      }
    } catch (err) {
      console.error("Error fetching agents:", err);
      setAgents([]);
      toast.error("Failed to load agents.");
    }
  }, [isAdmin, currentAgentId]);

  const fetchStats = useCallback(async () => {
    try {
      const response = await apiClient.get(`/api/compliance/metrics`);
      setStats((prev) => ({
        ...prev,
        ...response.data,
        complianceScore:
          response.data.complianceScore !== undefined
            ? response.data.complianceScore
            : 100,
        activeCalls: response.data.activeCalls || 0,
        connectedAgents: response.data.connectedAgents || 0,
        avgCallDuration: response.data.avgCallDuration || "0:00",
        failedCalls: response.data.failedCalls || 0,
        activeCampaigns: response.data.activeCampaigns || 0,
        totalCallsToday: response.data.totalCallsToday || 0,
        successRate: response.data.successRate || "0.0%",
        callsPerMinute: response.data.callsPerMinute || 0,
      }));
    } catch (err) {
      console.error("Error fetching stats:", err);
    }
  }, []);

  useEffect(() => {
    fetchCampaigns();
    fetchContactGroups();
    fetchTwilioNumbers();
    fetchBulkvsNumbers();
    fetchTelnyxNumbers();
    fetchPlivoNumbers();
    if (currentUser._id) {
      fetchAgents();
    }
    fetchStats();

    const pollInterval = setInterval(() => {
      fetchCampaigns();
      fetchStats();
    }, 5000);
    return () => clearInterval(pollInterval);
  }, [
    fetchCampaigns,
    fetchContactGroups,
    fetchTwilioNumbers,
    fetchBulkvsNumbers,
    fetchTelnyxNumbers,
    fetchPlivoNumbers,
    fetchAgents,
    fetchStats,
    currentUser._id
  ]);

  // --- Form Handlers ---

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setNewCampaign((prev) => ({ ...prev, [name]: value }));
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('audio/') && !file.name.match(/\.(mp3|wav|ogg)$/i)) {
      toast.error("Please select an audio file (MP3, WAV).");
      return;
    }

    const formData = new FormData();
    formData.append('voicemail', file);

    setUploadingMP3(true);
    try {
      const res = await apiClient.post('/api/upload/voicemail', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setNewCampaign(prev => ({
        ...prev,
        voicemailUrl: res.data.url,
        voicemailFilename: res.data.filename
      }));
      toast.success("Voicemail uploaded successfully!");
    } catch (err) {
      console.error("Error uploading MP3:", err);
      toast.error(err.response?.data?.message || "Failed to upload MP3.");
    } finally {
      setUploadingMP3(false);
    }
  };

  // Handler for Caller ID selection - adds to array
  const handleCallerIdAdd = (e) => {
    const newPhoneNumber = e.target.value;
    if (newPhoneNumber && !selectedCallerIds.includes(newPhoneNumber)) {
      const updatedCallerIds = [...selectedCallerIds, newPhoneNumber];
      setSelectedCallerIds(updatedCallerIds);
      setNewCampaign((prev) => ({ ...prev, callerIds: updatedCallerIds }));
      e.target.value = "";
    }
  };

  // Bulk add: add all numbers in the given index range (1-based)
  const handleAddRange = () => {
    const from = Math.max(1, parseInt(rangeFrom, 10) || 1);
    const to = Math.min(allCallerIdOptions.length, parseInt(rangeTo, 10) || allCallerIdOptions.length);
    if (from > to) { toast.warn("Invalid range: 'From' must be ≤ 'To'."); return; }
    const slice = allCallerIdOptions.slice(from - 1, to).map(n => n.phoneNumber);
    const newSet = [...new Set([...selectedCallerIds, ...slice])];
    setSelectedCallerIds(newSet);
    setNewCampaign(prev => ({ ...prev, callerIds: newSet }));
    toast.success(`Added ${newSet.length - selectedCallerIds.length} number(s) from range ${from}–${to}.`);
  };

  const handleSelectAll = () => {
    const all = allCallerIdOptions.map(n => n.phoneNumber);
    setSelectedCallerIds(all);
    setNewCampaign(prev => ({ ...prev, callerIds: all }));
    toast.info(`Selected all ${all.length} numbers.`);
  };

  const handleRemoveSelectedCallerId = (numberToRemove) => {
    const updatedCallerIds = selectedCallerIds.filter(
      (number) => number !== numberToRemove
    );
    setSelectedCallerIds(updatedCallerIds);
    setNewCampaign((prev) => ({ ...prev, callerIds: updatedCallerIds }));
  };


  const handleCallsPerMinuteChange = (e) => {
    const value = parseInt(e.target.value, 10);
    setCallsPerMinute(value);
    setNewCampaign((prev) => ({ ...prev, callsPerMinute: value }));
  };
  // NEW useEffect HOOK to update CSS variable
  useEffect(() => {
    const slider = document.querySelector(".range-slider");
    if (slider) {
      const min = parseInt(slider.min);
      const max = parseInt(slider.max);
      const val = parseInt(slider.value);
      const percentage = ((val - min) / (max - min)) * 100;
      slider.style.setProperty('--calls-per-minute-percentage', `${percentage}%`);
    }
  }, [callsPerMinute]);


  const handleCreateCampaign = async (e) => {
    e.preventDefault();
    setIsCreatingCampaign(true);
    try {
      // Ensure at least one callerId is selected
      if (newCampaign.callerIds.length === 0) {
        toast.error("Please select at least one Caller ID.");
        setIsCreatingCampaign(false);
        return;
      }

      const response = await apiClient.post(
        `/api/dialer/campaigns`,
        newCampaign
      );
      setCampaigns((prev) => [...prev, response.data.campaign]);
      // [Hydrogen 4] Also reset agentSimEnabled & agentSimAgentId after campaign creation
      // setNewCampaign({
      //   name: "",
      //   contactGroup: "",
      //   callerIds: [],
      //   assignedAgentId: isAdmin ? "auto" : currentAgentId,
      //   connectMode:      "ivr",
      //   agentConnectMode: "assigned",
      //   callsPerMinute: 30,
      //   voicemailUrl: "",
      //   pressOneForwardTo: "",
      //   pressOneLabel: "our agent",
      // });
      setNewCampaign({
        name: "",
        contactGroup: "",
        callerIds: [],
        assignedAgentId: isAdmin ? "auto" : currentAgentId,
        connectMode: "ivr",
        agentConnectMode: "assigned",
        callsPerMinute: 30,
        voicemailUrl: "",
        pressOneForwardTo: "",
        pressOneLabel: "our agent",
        agentSimEnabled: false,
        agentSimAgentId: "",
        defaultCountryCode: "auto",
      });
      setSelectedCallerIds([]); // Reset selected caller IDs in UI
      setCallsPerMinute(30);
      toast.success(response.data.message || "Campaign created successfully!");
    } catch (err) {
      console.error(
        "Error creating campaign:",
        err.response?.data || err.message
      );
      toast.error(err.response?.data?.message || "Failed to create campaign.");
    } finally {
      setIsCreatingCampaign(false);
    }
  };

  // --- Campaign Action Handlers (kept same as before) ---
  const handleToggleCampaignStatus = async (campaignId, currentStatus) => {
    const newStatus = currentStatus === "running" ? "paused" : "running";
    setLoading(true);
    try {
      const response = await apiClient.put(
        `/api/dialer/campaigns/${campaignId}/status`,
        { status: newStatus }
      );
      setCampaigns((prev) =>
        prev.map((campaign) =>
          campaign._id === campaignId
            ? { ...campaign, status: newStatus }
            : campaign
        )
      );
      toast.success(
        `Campaign ${response.data.campaign.name} ${newStatus === "running" ? "started" : "paused"
        }.`
      );
    } catch (err) {
      console.error(
        `Error toggling campaign status:`,
        err.response?.data || err.message
      );
      toast.error(
        err.response?.data?.message || `Failed to ${newStatus} campaign.`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteCampaign = async (campaignId) => {
    if (window.confirm("Are you sure you want to delete this campaign?")) {
      setLoading(true);
      try {
        await apiClient.delete(`/api/dialer/campaigns/${campaignId}`);
        setCampaigns((prev) =>
          prev.filter((campaign) => campaign._id !== campaignId)
        );
        toast.success("Campaign deleted successfully.");
      } catch (err) {
        console.error(
          `Error deleting campaign:`,
          err.response?.data || err.message
        );
        toast.error(
          err.response?.data?.message || "Failed to delete campaign."
        );
      } finally {
        setLoading(false);
      }
    }
  };

  // Merge Twilio + BulkVS + Telnyx + Plivo numbers into one list; exclude already-selected ones
  const allCallerIdOptions = [
    ...allTwilioNumbers.map(n => ({ phoneNumber: n.phoneNumber, label: `${n.phoneNumber} [Twilio]`, source: 'twilio' })),
    ...allBulkvsNumbers.map(n => ({ phoneNumber: n.phoneNumber, label: `${n.phoneNumber} [BulkVS]`, source: 'bulkvs' })),
    ...allTelnyxNumbers.map(n => ({ phoneNumber: n.phoneNumber, label: `${n.phoneNumber} [Telnyx]`, source: 'telnyx' })),
    ...allPlivoNumbers.map(n => ({ phoneNumber: n.phoneNumber, label: `${n.phoneNumber} [Plivo]`, source: 'plivo' })),
  ];
  const availableTwilioNumbers = allCallerIdOptions.filter(
    (n) => !selectedCallerIds.includes(n.phoneNumber)
  );

  return (
    <div className="auto-dialer-container">
      {/* Breadcrumb and Stats Grid - unchanged */}
      <div className="breadcrumb">
        <a href="/dashboard" className="home-icon">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
            <polyline points="9 22 9 12 15 12 15 22"></polyline>
          </svg>
        </a>
        <span>/</span>
        <a href="/dashboard">Dashboard</a>
        <span>/</span>
      </div>

      <div className="page-header">
        <h4>Auto Dialer</h4>
        <p className="subtitle">
          Configure and manage your automated calling campaigns
        </p>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">Active Calls</div>
            <div className="stat-icon phone5">
              <Phone size={16} />
            </div>
          </div>
          <div className="stat-value">{stats.activeCalls}</div>
          <div className="stat-change positive">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline>
              <polyline points="17 6 23 6 23 12"></polyline>
            </svg>
            <span>+12% vs last hour</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">Connected Agents</div>
            <div className="stat-icon agents5">
              <Users size={16} />
            </div>
          </div>
          <div className="stat-value">{stats.connectedAgents}</div>
          <div className="stat-change positive">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
              <polyline points="22 4 12 14.01 9 11.01"></polyline>
            </svg>
            <span>92% online</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">Avg. Call Duration</div>
            <div className="stat-icon duration5">
              <Clock size={16} />
            </div>
          </div>
          <div className="stat-value">{stats.avgCallDuration}</div>
          <div className="stat-change positive">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline>
              <polyline points="17 6 23 6 23 12"></polyline>
            </svg>
            <span>+5% vs yesterday</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">Failed Calls</div>
            <div className="stat-icon failed5">
              <XCircle size={16} />
            </div>
          </div>
          <div className="stat-value">{stats.failedCalls}</div>
          <div className="stat-change negative">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="8" x2="12" y2="12"></line>
              <line x1="12" y1="16" x2="12.01" y2="16"></line>
            </svg>
            <span>2% failure rate</span>
          </div>
        </div>
      </div>

      <div className="main-content">
        <div className="left-panel">
          <div className="panel-content">
            <h2>New Campaign</h2>
            <p style={{ fontSize: 12, opacity: 0.72, marginBottom: 14, lineHeight: 1.45 }}>
              <strong>Quick Guide:</strong> Select one or more Caller IDs, pick your Contact Group and Country Prefix (+1 default, or +91 for India), then choose either a Live Agent / AI Agent or an MP3 Voicemail before launching.
            </p>

            <div className="form-group">
              <label>Campaign Title</label>
              <input
                type="text"
                name="name"
                value={newCampaign.name}
                onChange={handleInputChange}
                placeholder="Enter campaign title"
              />
            </div>

            {/* CALLER ID SELECTION — one-by-one + range selector */}
            <div className="form-group">
              <label>
                Caller IDs
                {selectedCallerIds.length > 0 && (
                  <span style={{ fontWeight: 400, fontSize: 11, marginLeft: 8, opacity: 0.7 }}>
                    {selectedCallerIds.length} selected
                  </span>
                )}
              </label>

              {/* Selected tags */}
              <div className="selected-caller-ids-container">
                {selectedCallerIds.map((number) => (
                  <div key={number} className="selected-caller-id-tag">
                    {number}
                    <button type="button" onClick={() => handleRemoveSelectedCallerId(number)}>
                      &times;
                    </button>
                  </div>
                ))}
              </div>

              {/* One-by-one dropdown */}
              <div className="select-wrapper">
                <select name="callerIdSelect" value="" onChange={handleCallerIdAdd}>
                  <option value="">Pick one to add…</option>
                  {availableTwilioNumbers.map((n) => (
                    <option key={n.phoneNumber} value={n.phoneNumber}>{n.label}</option>
                  ))}
                </select>
              </div>

              {/* Range selector — shown when there are enough numbers to warrant it */}
              {allCallerIdOptions.length > 10 && (
                <div style={{ marginTop: 10, padding: '10px 12px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, opacity: 0.8 }}>Bulk Range Select</div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12, opacity: 0.7 }}>From</span>
                    <input
                      type="number" min={1} max={allCallerIdOptions.length}
                      value={rangeFrom}
                      onChange={e => setRangeFrom(e.target.value)}
                      style={{ width: 72, padding: '4px 8px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'inherit', fontSize: 13 }}
                    />
                    <span style={{ fontSize: 12, opacity: 0.7 }}>To</span>
                    <input
                      type="number" min={1} max={allCallerIdOptions.length}
                      value={rangeTo}
                      onChange={e => setRangeTo(e.target.value)}
                      style={{ width: 72, padding: '4px 8px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'inherit', fontSize: 13 }}
                    />
                    <span style={{ fontSize: 11, opacity: 0.5 }}>of {allCallerIdOptions.length}</span>
                    <button type="button"
                      onClick={handleAddRange}
                      style={{ padding: '4px 12px', borderRadius: 6, border: 'none', background: '#6c63ff', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                    >
                      + Add Range
                    </button>
                    <button type="button"
                      onClick={handleSelectAll}
                      style={{ padding: '4px 12px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: 'inherit', fontSize: 12, cursor: 'pointer' }}
                    >
                      Select All
                    </button>
                    <button type="button"
                      onClick={() => { setSelectedCallerIds([]); setNewCampaign(p => ({ ...p, callerIds: [] })); }}
                      style={{ padding: '4px 12px', borderRadius: 6, border: '1px solid rgba(255,50,50,0.4)', background: 'transparent', color: '#ff6b6b', fontSize: 12, cursor: 'pointer' }}
                    >
                      Clear All
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="form-group">
              <label>Contact Group</label>
              <div className="select-wrapper">
                <select
                  name="contactGroup"
                  value={newCampaign.contactGroup}
                  onChange={handleInputChange}
                >
                  <option value="">Select a group</option>
                  {contactGroups.map((group) => (
                    <option key={group._id} value={group._id}>
                      {group.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* [Hydrogen 4] Selectable Dialing Country Prefix per campaign */}
            <div className="form-group">
              <label htmlFor="campaign-country-prefix">Phone Country Prefix</label>
              <div className="select-wrapper">
                <CountryPrefixSelect
                  id="campaign-country-prefix"
                  value={newCampaign.defaultCountryCode}
                  onChange={(val) => setNewCampaign((prev) => ({ ...prev, defaultCountryCode: val }))}
                  includeAuto={true}
                  autoLabel="Auto — Use Contact Prefix (Default: +1)"
                />
              </div>
              <small style={{ opacity: 0.65, fontSize: 11, display: 'block', marginTop: 4 }}>
                Uses +1 by default, or honors each contact&apos;s uploaded prefix (+91, etc.). Pick +91 to override older 10-digit lists.
              </small>
            </div>

            <div className="form-group">
              <label>Assign Agent (Optional)</label>
              <div className="select-wrapper">
                <select
                  name="assignedAgentId"
                  value={newCampaign.assignedAgentId}
                  onChange={handleInputChange}
                  disabled={!isAdmin && agents.length === 1 && agents[0]._id === currentAgentId}
                >
                  {isAdmin && <option value="auto">Auto-assign to available agents</option>}
                  {agents.map((agent) => (
                    <option key={agent._id} value={agent._id}>
                      {agent.firstName} {agent.lastName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Agent Selection Strategy — always agent-connect, no IVR */}
            <div className="form-group">
              <label>Agent Connection Strategy</label>
              <div className="select-wrapper">
                <select name="agentConnectMode" value={newCampaign.agentConnectMode} onChange={handleInputChange}>
                  <option value="assigned">Assigned Agent only (call rings assigned agent)</option>
                  <option value="any_available">Any available agent (auto-balance when agents are free)</option>
                </select>
              </div>
              <small style={{ opacity: 0.6, fontSize: 11 }}>When set to "Any available", dialing slows automatically when all agents are busy.</small>
            </div>

            <div className="form-group">
              <label>Calls per Minute: {callsPerMinute}</label>
              <input
                type="range"
                min="1"
                max="10"
                value={callsPerMinute}
                onChange={handleCallsPerMinuteChange}
                className="range-slider"
              />
            </div>

            <hr className="my-3" />
            <h6 className="mb-2">IVR Voicemail Settings</h6>

            <div className="form-group">
              <label>Upload MP3 Voicemail</label>
              <input
                type="file"
                accept="audio/*"
                className="form-control"
                onChange={handleFileUpload}
                disabled={uploadingMP3}
              />
              {uploadingMP3 && <small className="text-secondary d-block mt-1">Uploading...</small>}
              {newCampaign.voicemailUrl && (
                <div className="mt-2">
                  <small className="text-success d-block mb-1">Uploaded successfully</small>
                  <audio controls src={`${apiClient.defaults.baseURL}/api/upload/play/${newCampaign.voicemailFilename || newCampaign.voicemailUrl.split('/').pop()}`} style={{ height: '30px', width: '100%' }} />
                </div>
              )}
            </div>

            <div className="form-group">
              <label>Press 1 — Label (spoken by IVR)</label>
              <input
                type="text"
                name="pressOneLabel"
                value={newCampaign.pressOneLabel}
                onChange={handleInputChange}
                className="form-control"
                placeholder="e.g. our agent, Sales, John"
                maxLength={100}
              />
              <small style={{ opacity: 0.6, fontSize: 11 }}>Caller hears: "Press 1 to reach <em>{newCampaign.pressOneLabel || 'our agent'}</em>."</small>
            </div>

            <div className="form-group">
              <label>Press 1 — Forward Number</label>
              <input
                type="text"
                name="pressOneForwardTo"
                value={newCampaign.pressOneForwardTo}
                onChange={handleInputChange}
                className="form-control"
                placeholder="e.g. +12345678900"
              />
            </div>
            {/* AI Agent Simulator Toggle */}
            <AgentSimulatorCampaignSelector
              agentSimEnabled={newCampaign.agentSimEnabled}
              agentSimAgentId={newCampaign.agentSimAgentId}
              onChange={(vals) => setNewCampaign(prev => ({ ...prev, ...vals }))}
            />



            <button
              className="start-campaign-btn"
              onClick={handleCreateCampaign}
              disabled={isCreatingCampaign || loading}
            >
              {isCreatingCampaign ? (
                <>
                  <span className="spinner"></span> Processing...
                </>
              ) : (
                <>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polygon points="5 3 19 12 5 21 5 3"></polygon>
                  </svg>
                  Create Campaign
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right Panel and Table Section - unchanged */}
        <div className="right-panel">
          <div className="panel-content">
            <h2>Campaign Statistics</h2>

            <div className="stat-grid">
              <div className="stat-box light-blue">
                <div className="stat-title">Active Campaigns</div>
                <div className="stat-number">{stats.activeCampaigns}</div>
              </div>

              <div className="stat-box light-green">
                <div className="stat-title">Total Calls Today</div>
                <div className="stat-number">{stats.totalCallsToday}</div>
              </div>

              <div className="stat-box light-purple">
                <div className="stat-title">Success Rate</div>
                <div className="stat-number">{stats.successRate}</div>
              </div>

              <div className="stat-box light-orange">
                <div className="stat-title">Calls/Min</div>
                <div className="stat-number">{stats.callsPerMinute}</div>
              </div>
            </div>

            <div className="compliance-section">
              <div className="compliance-header">
                <h3>Compliance Score</h3>
                <div className="compliance-info">TCPA & FDCPA Compliance</div>
              </div>

              <div className="compliance-progress">
                <div className="progress-bar">
                  <div
                    className="progress-fill"
                    style={{ width: `${stats.complianceScore}%` }}
                  ></div>
                </div>
                <div className="compliance-value">
                  {stats.complianceScore.toFixed(1)}%
                </div>
              </div>

              <div className="compliance-message">
                {stats.complianceScore >= 90
                  ? "Excellent"
                  : stats.complianceScore >= 70
                    ? "Good"
                    : "Needs Improvement"}{" "}
                compliance score
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="table-section">
        <div className="table-container">
          <table className="campaigns-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Assigned Agent</th>
                <th>Status</th>
                <th>Start/Stop</th>
                <th>Date and Time</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((campaign) => (
                <tr key={campaign._id}>
                  <td>
                    {campaign.name}
                    {/* [Hydrogen 4] Show AI badge when campaign uses Agent Simulator */}
                    {campaign.agentSimEnabled && (
                      <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, padding: '2px 7px', borderRadius: 12, background: '#e0f2fe', color: '#0369a1' }}>
                        🤖 AI Agent
                      </span>
                    )}
                  </td>
                  <td>
                    {campaign.assignedAgentId?.firstName
                      ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 24, height: 24, borderRadius: '50%', background: 'linear-gradient(135deg,#6c63ff,#00d4aa)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 10, fontWeight: 700, flexShrink: 0 }}>
                            {campaign.assignedAgentId.firstName[0]}{campaign.assignedAgentId.lastName?.[0] || ''}
                          </span>
                          <span style={{ fontWeight: 500 }}>{campaign.assignedAgentId.firstName} {campaign.assignedAgentId.lastName || ''}</span>
                        </span>
                      ) : (
                        <span style={{ color: '#9ca3af', fontSize: 12 }}>Admin</span>
                      )
                    }
                  </td>
                  <td>
                    <span
                      className={`status-badge ${campaign.status.toLowerCase()}`}
                    >
                      {campaign.status}
                    </span>
                  </td>
                  <td>
                    <button
                      className={`control-btn ${campaign.status === "running" ? "running" : "stopped"
                        }`}
                      onClick={() =>
                        handleToggleCampaignStatus(
                          campaign._id,
                          campaign.status
                        )
                      }
                      disabled={
                        loading ||
                        campaign.status === "completed" ||
                        campaign.status === "failed" ||
                        campaign.status === "pending"
                      }
                    >
                      {campaign.status === "running" ? "Running" : campaign.status === "pending" ? "Processing..." : "Stopped"}
                    </button>
                  </td>
                  <td>{new Date(campaign.createdAt).toLocaleString()}</td>
                  <td>
                    <div className="action-buttons">
                      {(campaign.status === "queued" ||
                        campaign.status === "paused" ||
                        campaign.status === "pending") && (
                          <button
                            className="action-btn next"
                            onClick={() =>
                              handleToggleCampaignStatus(
                                campaign._id,
                                campaign.status
                              )
                            }
                            disabled={loading || campaign.status === "pending"}
                          >
                            Start Campaign
                          </button>
                        )}
                      <button
                        className="action-btn delete"
                        onClick={() => handleDeleteCampaign(campaign._id)}
                        disabled={loading}
                      >
                        Delete
                      </button>
                      <button
                        className="action-btn report"
                        onClick={() =>
                          navigate(`/dialer/campaigns/${campaign._id}/report`)
                        }
                      >
                        Report
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Admin-only Calls-Per-Minute limit per agent ───────────────────── */}
      {isAdmin && agents.length > 0 && (
        <div className="volume-panel">
          <div className="volume-panel-header">
            <div>
              <h3>⚡ Agent Calls-Per-Minute Limits</h3>
              <small>Admin-controlled — set the dialing speed limit per agent. Agents cannot change this.</small>
            </div>
            <div className="volume-bulk-row">
              <span className="volume-bulk-label">Set all agents:</span>
              <input
                type="range"
                min="1"
                max="60"
                defaultValue="10"
                id="bulk-cpm-slider"
                className="range-slider"
                style={{ width: 120 }}
                onChange={async (e) => {
                  const val = parseInt(e.target.value, 10);
                  try {
                    await apiClient.patch('/api/agents/volume/all', { volume: val });
                    setAgents(prev => prev.map(a => ({ ...a, volume: val })));
                  } catch { }
                }}
              />
              <span className="volume-value">{agents[0]?.volume ?? 10}/min</span>
            </div>
          </div>
          <div className="volume-agents-grid">
            {agents.map(agent => (
              <div key={agent._id} className="volume-agent-card">
                <div className="volume-agent-name">{agent.firstName} {agent.lastName}</div>
                <div className="volume-slider-row">
                  <input
                    type="range"
                    min="1"
                    max="60"
                    value={agent.volume ?? 10}
                    className="range-slider"
                    onChange={async (e) => {
                      const val = parseInt(e.target.value, 10);
                      setAgents(prev => prev.map(a => a._id === agent._id ? { ...a, volume: val } : a));
                      try {
                        await apiClient.patch(`/api/agents/${agent._id}/volume`, { volume: val });
                      } catch { }
                    }}
                  />
                  <span className="volume-value">{agent.volume ?? 10}/min</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

