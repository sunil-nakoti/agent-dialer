import React, { useState, useEffect } from "react";
import { Upload, Check, ArrowRight, RotateCcw, ChevronUp } from "lucide-react";
import Swal from "sweetalert2";
import "@/css/ImportContactModal.css";
import CountryPrefixSelect from "../../../components/CountryPrefixSelect";

const ImportContactModal = ({ isOpen, onClose }) => {
  const [currentStep, setCurrentStep] = useState(1);
  const [file, setFile] = useState(null);
  const [previewData, setPreviewData] = useState({
    columns: [
      "FIRSTNAME", "LASTNAME", "MAILINGADDRESS", "MAILINGCITY", "MAILINGSTATE", "MAILINGZIP",
      "PROPERTYADDRESS", "PROPERTYCITY", "PROPERTYSTATE", "PROPERTYZIP", "PHONE1", "PHONE2", "PHONE3", "TIMEZONE"
    ],
    data: [{
      FIRSTNAME: "Deep", LASTNAME: "nk", MAILINGADDRESS: "suny25@gmail.com", MAILINGCITY: "usa",
      MAILINGSTATE: "usa", MAILINGZIP: "123456789", PROPERTYADDRESS: "usa", PROPERTYCITY: "usa",
      PROPERTYSTATE: "usa", PROPERTYZIP: "123456", PHONE1: "1234567890", PHONE2: "1234567890", PHONE3: "1234567890", TIMEZONE: "America/Los_Angeles"
    }]
  });
  const [mappings, setMappings] = useState({});
  const [showPreview, setShowPreview] = useState(true);
  const [groupOption, setGroupOption] = useState("create");
  const [newGroupName, setNewGroupName] = useState("");
  const [groupDescription, setGroupDescription] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [importSuccess, setImportSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [existingGroups, setExistingGroups] = useState([]);
  const [selectedExistingGroupId, setSelectedExistingGroupId] = useState("");
  // Tracks live progress from the async job (percent, imported count, etc.)
  const [importProgress, setImportProgress] = useState(null);
  // [Hydrogen 4] Selectable phone country prefix on CSV upload (default '+1'; phones stay 10-digit for other tabs)
  const [defaultCountryCode, setDefaultCountryCode] = useState("+1");


  const fieldMappings = {
    'FIRSTNAME': 'firstName', 'LASTNAME': 'lastName', 'MAILINGADDRESS': 'mailingAddress',
    'MAILINGCITY': 'mailingCity', 'MAILINGSTATE': 'mailingState', 'MAILINGZIP': 'mailingZip',
    'PROPERTYADDRESS': 'propertyAddress', 'PROPERTYCITY': 'propertyCity',
    'PROPERTYSTATE': 'propertyState', 'PROPERTYZIP': 'propertyZip',
    'PHONE1': 'phone1', 'PHONE2': 'phone2', 'PHONE3': 'phone3', 'TIMEZONE': 'timeZone'
  };

  // ─────────────────────────────────────────────────────────────
  // safeParseError — Safely reads an error response from the server
  // ─────────────────────────────────────────────────────────────
  // PROBLEM: When we call `response.json()` on an error response that's
  // actually an HTML page (e.g. a 500 crash page, a 413 payload too large
  // page, or a 404 not found page), it throws:
  //   "JSON.parse: unexpected character at line 1 column 1"
  //
  // FIX: Read the body as text first (always safe), then TRY to parse as
  // JSON. If it fails, just use the raw text as the error message.
  // ─────────────────────────────────────────────────────────────
  const safeParseError = async (response) => {
    const text = await response.text();  // always works — returns the raw body
    try {
      const json = JSON.parse(text);     // try to parse as JSON
      return json.message || JSON.stringify(json);
    } catch {
      // The body was HTML or plain text — just clean it up for display
      // Strip HTML tags so we don't show raw <html>...<body>... to the user
      return text.replace(/<[^>]*>/g, '').trim().slice(0, 200) || `HTTP ${response.status} Error`;
    }
  };

  useEffect(() => {
    if (isOpen && groupOption === "existing") {
      fetchGroups();
      // Reset selected group when switching to "existing" or opening modal
      setSelectedExistingGroupId("");
    }
  }, [isOpen, groupOption]);

  const fetchGroups = async () => {
    try {
      const token = localStorage.getItem('token');
      // [Hydrogen 4] Original: const response = await fetch(`${import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com'}/api/contacts/groups`, {
      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL || ''}/api/contacts/groups`, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to fetch groups');
      const data = await response.json();
      setExistingGroups(data);
    } catch (error) {
      console.error('Error fetching groups:', error);
      Swal.fire({
        icon: 'error',
        title: 'Error',
        text: 'Failed to load contact groups. Please try again.',
      });
    }
  };

  const handleFileUpload = async (e) => {
    const selectedFile = e.target.files[0];
    if (selectedFile) {
      setFile(selectedFile);
      setErrorMessage("");

      try {
        const formData = new FormData();
        formData.append('file', selectedFile);

        // [Hydrogen 4] Original: const BASE_URL = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
        const BASE_URL = import.meta.env.VITE_BACKEND_URL || '';
        const token = localStorage.getItem('token');
        const response = await fetch(`${BASE_URL}/api/contacts/parse-csv`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
          },
          body: formData
        });

        if (!response.ok) {
          // ✅ Use safeParseError instead of response.json()
          // This handles HTML error pages, plain text, and JSON equally
          const errMsg = await safeParseError(response);
          throw new Error(errMsg);
        }

        const data = await response.json();
        setPreviewData({
          columns: data.columns,
          data: data.data.slice(0, 5)
        });

        handleAutoMap(data.columns);
        Swal.fire({
          icon: 'success',
          title: 'File Uploaded',
          text: `Successfully parsed ${selectedFile.name}!`,
          timer: 1500,
          showConfirmButton: false
        });
      } catch (error) {
        setErrorMessage('Upload error: ' + error.message);
        Swal.fire({
          icon: 'error',
          title: 'Upload Error',
          text: error.message,
        });
      }
    }
  };

  const handleAutoMap = (columns = previewData.columns) => {
    const newMappings = {};
    columns.forEach(column => {
      const normalized = column.toUpperCase().trim();
      if (fieldMappings[normalized]) {
        newMappings[column] = fieldMappings[normalized];
      } else if (normalized.includes('FIRST')) {
        newMappings[column] = 'firstName';
      } else if (normalized.includes('LAST')) {
        newMappings[column] = 'lastName';
      } else if (normalized.includes('EMAIL')) {
        newMappings[column] = 'mailingAddress';
      }
    });

    setMappings(newMappings);
    Swal.fire({
      icon: 'success',
      title: 'Auto-Mapping Complete',
      text: 'Columns have been automatically mapped!',
      timer: 1500,
      showConfirmButton: false
    });
  };

  // ============================================================
  // handleImport — Uses the async endpoint for large file support
  // ============================================================
  // How this works:
  //   1. POST /import-async  → server responds instantly with jobId
  //   2. Start polling loop every 2 seconds
  //   3. Each poll calls GET /import-status/:jobId
  //   4. Update the progress bar based on { percent, imported, total }
  //   5. When status === 'completed', stop polling and show result
  // ============================================================
  const handleImport = async () => {
    if (!hasRequiredMappings()) {
      Swal.fire({ icon: 'warning', title: 'Validation Error', text: 'First Name and Last Name mappings are required!' });
      return;
    }
    if (groupOption === "create" && !newGroupName) {
      Swal.fire({ icon: 'warning', title: 'Validation Error', text: 'Please provide a group name!' });
      return;
    }
    if (groupOption === "existing" && !selectedExistingGroupId) {
      Swal.fire({ icon: 'warning', title: 'Validation Error', text: 'Please select an existing group!' });
      return;
    }

    try {
      setIsImporting(true);
      setErrorMessage("");
      setImportProgress({ status: 'starting', percent: 0, imported: 0, total: 0 });

      const importData = {
        mappings,
        groupInfo: {
          option: groupOption,
          newGroupName: groupOption === 'create' ? newGroupName : '',
          groupDescription: groupOption === 'create' ? groupDescription : '',
          existingGroupId: groupOption === 'existing' ? selectedExistingGroupId : ''
        },
        fileName: file.name,
        defaultCountryCode, // [Hydrogen 4] Passed to CSV importer to store per-contact countryCode & timezone without breaking 10-digit phones
      };

      const formData = new FormData();
      formData.append('file', file);
      formData.append('importConfig', JSON.stringify(importData));

      // Step 1: POST to /import-async — gets jobId back immediately (< 1 second)
      // [Hydrogen 4] Original: const BASE_URL = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com';
      const BASE_URL = import.meta.env.VITE_BACKEND_URL || '';
      const token = localStorage.getItem('token');
      const response = await fetch(`${BASE_URL}/api/contacts/import-async`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
        },
        body: formData
      });

      if (!response.ok) {
        // ✅ safeParseError handles HTML error pages safely
        // (the old code crashed here with "unexpected character" when server returned HTML)
        const errMsg = await safeParseError(response);
        throw new Error(errMsg);
      }

      const { jobId } = await response.json();

      // Step 2: Start polling every 2 seconds for job progress.
      // Rules:
      //   • Stop immediately on any non-2xx HTTP response (401, 404, 500, etc.)
      //   • Stop when job.status === 'completed' or 'failed'
      //   • Hard-stop after 30 minutes as a safety net against orphaned intervals
      let pollInterval;
      const MAX_POLL_DURATION_MS = 30 * 60 * 1000; // 30 min safety net
      const pollStart = Date.now();

      const stopPolling = (reason) => {
        clearInterval(pollInterval);
        console.log('[Import] Polling stopped:', reason);
      };

      pollInterval = setInterval(async () => {
        // Safety net: stop after 30 minutes no matter what
        if (Date.now() - pollStart > MAX_POLL_DURATION_MS) {
          stopPolling('max duration exceeded');
          setIsImporting(false);
          setErrorMessage('Import timed out after 30 minutes. Please try again.');
          return;
        }

        try {
          const statusRes = await fetch(`${BASE_URL}/api/contacts/import-status/${jobId}`);

          // ── STOP on any HTTP error — do NOT retry silently ──────────────────
          if (!statusRes.ok) {
            const errText = await statusRes.text().catch(() => `HTTP ${statusRes.status}`);
            let errMsg;
            try { errMsg = JSON.parse(errText).message; } catch { errMsg = errText.slice(0, 150); }

            stopPolling(`HTTP ${statusRes.status}`);
            setIsImporting(false);
            setImportProgress(null);
            setErrorMessage(`Import polling stopped: ${errMsg || `HTTP ${statusRes.status}`}`);
            Swal.fire({
              icon: 'error',
              title: 'Import Monitoring Failed',
              text: `Could not retrieve import status (${statusRes.status}). The import may still be running in the background. Please refresh the page to check your contacts.`,
            });
            return;
          }

          const job = await statusRes.json();

          // Update the progress bar
          setImportProgress({
            status: job.status,
            percent: job.percent || 0,
            imported: job.imported || 0,
            failed: job.failed || 0,
            total: job.total || 0,
          });

          // ── Job finished successfully ──────────────────────────────────────
          if (job.status === 'completed') {
            stopPolling('completed');
            setIsImporting(false);
            setImportSuccess(true);
            Swal.fire({
              icon: 'success',
              title: 'Import Complete!',
              html: `<b>${(job.imported || 0).toLocaleString()}</b> contacts imported${job.failed > 0 ? `<br/><span style="color:orange">${job.failed} records failed validation</span>` : ''}`,
              timer: 3000,
              showConfirmButton: false,
            });
            setTimeout(() => onClose(true), 3000);
            return;
          }

          // ── Job failed on the server ───────────────────────────────────────
          if (job.status === 'failed') {
            stopPolling('failed');
            setIsImporting(false);
            setImportProgress(null);
            setErrorMessage(`Import failed: ${job.error || 'Unknown server error'}`);
            Swal.fire({
              icon: 'error',
              title: 'Import Failed',
              text: job.error || 'The import failed on the server. Please check your CSV and try again.',
            });
          }

        } catch (networkErr) {
          // Network error (e.g. server down) — stop rather than loop forever
          stopPolling('network error');
          setIsImporting(false);
          setImportProgress(null);
          setErrorMessage(`Network error while monitoring import: ${networkErr.message}`);
          Swal.fire({
            icon: 'error',
            title: 'Connection Lost',
            text: 'Lost connection to the server while monitoring the import. The import may still be running — please refresh to check your contacts.',
          });
        }
      }, 2000);


    } catch (error) {
      setIsImporting(false);
      setImportProgress(null);
      setErrorMessage('Import failed: ' + error.message);
      Swal.fire({ icon: 'error', title: 'Import Failed', text: error.message });
    }
  };


  const handleDrop = (e) => {
    e.preventDefault();
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile && droppedFile.name.endsWith('.csv')) {
      setFile(droppedFile);
      handleFileUpload({ target: { files: [droppedFile] } });
    } else {
      setErrorMessage('Please upload a CSV file');
      Swal.fire({
        icon: 'error',
        title: 'Invalid File',
        text: 'Please upload a CSV file!',
      });
    }
  };

  const handleSearch = (e) => {
    const searchTerm = e.target.value.toLowerCase();
    if (!searchTerm) return;

    const filteredColumns = previewData.columns.filter(column =>
      column.toLowerCase().includes(searchTerm)
    );

    if (filteredColumns.length === 0) {
      Swal.fire({
        icon: 'info',
        title: 'No Results',
        text: 'No columns match your search term.',
        timer: 1500,
        showConfirmButton: false
      });
    }
    console.log('Filtered columns:', filteredColumns);
  };

  const hasRequiredMappings = () => {
    let hasFirstName = false;
    let hasLastName = false;

    Object.values(mappings).forEach(value => {
      if (value === 'firstName') hasFirstName = true;
      if (value === 'lastName') hasLastName = true;
    });

    return hasFirstName && hasLastName;
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay">
      <div className="import-modal">
        <div className="modal-header">
          <h2>Import Contacts</h2>
          <p>Import bulk contacts into database</p>
          <button className="close-button" onClick={() => onClose(false)}>×</button>
        </div>

        <div className="steps-container">
          {[
            { icon: <Upload size={20} />, title: "Upload File", desc: "Upload your CSV file" },
            { icon: <svg width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14h-2v-4H8v-2h4V7h2v4h4v2h-4v4z" /></svg>, title: "Map Columns", desc: "Map CSV columns to contact fields" },
            { icon: <Check size={20} />, title: "Validate", desc: "Validate your data" }
          ].map((step, index) => (
            <div key={index} className={`step-item ${currentStep >= index + 1 ? "active" : ""}`}>
              <div className="step-icon">
                <div className="icon-container">{step.icon}</div>
              </div>
              <div className="step-text">
                <div className="step-title">{step.title}</div>
                <div className="step-description">{step.desc}</div>
              </div>
            </div>
          ))}
        </div>

        {errorMessage && <div className="error-message">{errorMessage}</div>}
        {importSuccess && <div className="success-message"><Check size={20} /> Import successful!</div>}

        {/* Live Progress Bar — shown while isImporting is true */}
        {isImporting && importProgress && (
          <div style={{ padding: '12px 24px', background: '#1a1a2e', borderRadius: 8, margin: '0 24px 12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 13, color: '#a0aec0' }}>
              {/* Show how many contacts imported so far out of total */}
              <span>Importing contacts...</span>
              <span>
                {importProgress.imported.toLocaleString()} imported
                {importProgress.total > 0 && ` / ${importProgress.total.toLocaleString()} total`}
              </span>
            </div>
            {/* Progress bar — width driven by percent from the polling response */}
            <div style={{ background: '#2d3748', borderRadius: 4, height: 10, overflow: 'hidden' }}>
              <div style={{
                height: '100%',
                width: `${importProgress.percent}%`,
                background: 'linear-gradient(90deg, #4299e1, #48bb78)',
                transition: 'width 0.5s ease',  // smooth animation as percentage increases
                borderRadius: 4
              }} />
            </div>
            <div style={{ textAlign: 'right', fontSize: 12, color: '#68d391', marginTop: 4 }}>
              {importProgress.percent}%
              {importProgress.failed > 0 && <span style={{ color: '#fc8181', marginLeft: 8 }}>{importProgress.failed} failed</span>}
            </div>
          </div>
        )}


        {currentStep === 1 && (
          <div className="step-content">
            <div className="file-upload-area" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
              <input type="file" id="csv-upload" accept=".csv" className="hidden-input" onChange={handleFileUpload} />
              <label htmlFor="csv-upload" className="upload-label">
                <div className="upload-icon">
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2">
                    <path d="M14 3v4a1 1 0 0 0 1 1h4"></path>
                    <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z"></path>
                  </svg>
                </div>
                <div className="upload-text">Drag and drop your CSV file here, or click to select file</div>
                <div className="upload-info">Only CSV files are supported</div>
              </label>
              {file && <div className="selected-file"><span>Selected file: {file.name}</span></div>}
            </div>
          </div>
        )}

        {currentStep === 2 && (
          <div className="step-content">
            <div className="mapping-tools">
              <input
                type="text"
                placeholder="Search columns..."
                className="search-input"
                onChange={handleSearch}
              />
              <button className="auto-map-btn" onClick={() => handleAutoMap()}>
                <RotateCcw size={16} /> Auto-Map
              </button>
              <button className="sort-btn">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M7 15V9"></path><path d="M11 11v4"></path><path d="M15 9v6"></path>
                </svg>
              </button>
              <button className="preview-toggle" onClick={() => setShowPreview(!showPreview)}>
                <ChevronUp size={16} /> {showPreview ? "Hide Preview" : "Show Preview"}
              </button>
            </div>

            {showPreview && (
              <div className="data-preview">
                <h3>Data Preview</h3>
                <div className="preview-info">First {previewData.data.length} rows of your data</div>
                <div className="table-container">
                  <table className="preview-table">
                    <thead>
                      <tr>
                        {previewData.columns.map((column, index) => <th key={index}>{column}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {previewData.data.map((row, rowIndex) => (
                        <tr key={rowIndex}>
                          {previewData.columns.map((column, colIndex) => (
                            <td key={colIndex}>{row[column]}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="mapping-section">
              {/* [Hydrogen 4] Country Phone Prefix selector for CSV import */}
              <div style={{ padding: '12px 14px', marginBottom: 14, borderRadius: 8, background: 'rgba(99, 102, 241, 0.08)', border: '1px solid rgba(99, 102, 241, 0.25)' }}>
                <label htmlFor="import-country-prefix" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
                  Default Phone Country Prefix
                </label>
                <CountryPrefixSelect
                  id="import-country-prefix"
                  value={defaultCountryCode}
                  onChange={setDefaultCountryCode}
                  className="mapping-select"
                />
                <div style={{ fontSize: 11.5, marginTop: 6, opacity: 0.75 }}>
                  Supports 10-digit numbers or +country numbers (e.g. +91...). Contacts keep their 10-digit format for all other tabs while saving this prefix &amp; timezone for dialing.
                </div>
              </div>
              {previewData.columns.map((column, index) => {
                const sampleValue = previewData.data.length > 0 ? previewData.data[0][column] : '';
                return (
                  <div className="mapping-item" key={index}>
                    <div className="mapping-source">
                      <div className="source-label">
                        {column} {index < 2 && <span className="required-tag">Required</span>}
                      </div>
                      <div className="source-preview">Preview: {sampleValue || 'N/A'}</div>
                    </div>
                    <div className="mapping-target">
                      <select
                        className="mapping-select"
                        value={mappings[column] || ''}
                        onChange={(e) => setMappings({ ...mappings, [column]: e.target.value })}
                      >
                        <option value="">-- Do Not Import --</option>
                        <option value="firstName">First Name</option>
                        <option value="lastName">Last Name</option>
                        <option value="mailingAddress">Mailing Address</option>
                        <option value="mailingCity">Mailing City</option>
                        <option value="mailingState">Mailing State</option>
                        <option value="mailingZip">Mailing Zip</option>
                        <option value="propertyAddress">Property Address</option>
                        <option value="propertyCity">Property City</option>
                        <option value="propertyState">Property State</option>
                        <option value="propertyZip">Property Zip</option>
                        <option value="phone1">Phone 1</option>
                        <option value="phone2">Phone 2</option>
                        <option value="phone3">Phone 3</option>
                        <option value="timeZone">TimeZone</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {currentStep === 3 && (
          <div className="step-content">
            <div className="validation-summary">
              <h3>Import Summary</h3>
              {[
                { label: "File Name", value: file ? file.name : "sample.csv" },
                { label: "Total Records", value: previewData.data.length },
                { label: "Country Prefix", value: defaultCountryCode },
                { label: "Mapped Columns", value: `${Object.keys(mappings).length} of ${previewData.columns.length}` },
                {
                  label: "Validation Status",
                  value: hasRequiredMappings() ?
                    <><Check size={16} /> Valid</> :
                    <>⚠ First Name and Last Name mapping required</>,
                  className: hasRequiredMappings() ? 'valid' : 'invalid'
                }
              ].map((item, index) => (
                <div className="summary-item" key={index}>
                  <div className="summary-label">{item.label}</div>
                  <div className={`summary-value ${item.className || ''}`}>{item.value}</div>
                </div>
              ))}
            </div>

            <div className="group-section">
              <h3>Contact Group</h3>
              <div className="group-options">
                {["create", "existing"].map(option => (
                  <div className="group-option" key={option}>
                    <input
                      type="radio"
                      id={`${option}-group`}
                      name="group-option"
                      value={option}
                      checked={groupOption === option}
                      onChange={() => setGroupOption(option)}
                    />
                    <label htmlFor={`${option}-group`}>
                      <div className="option-title">
                        {option === "create" ? "Create New Group" : "Use Existing Group"}
                      </div>
                      <div className="option-description">
                        {option === "create" ? "Create a new group for these contacts" : "Add contacts to an existing group"}
                      </div>
                    </label>
                  </div>
                ))}
              </div>

              {groupOption === "create" ? (
                <>
                  <div className="form-group">
                    <label htmlFor="group-name">New Group Name*</label>
                    <input
                      type="text"
                      id="group-name"
                      placeholder="Enter group name"
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="group-description">Description (Optional)</label>
                    <textarea
                      id="group-description"
                      placeholder="Enter group description"
                      value={groupDescription}
                      onChange={(e) => setGroupDescription(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <div className="form-group">
                  <label htmlFor="existing-group-select">Select Group</label>
                  {/* Step 2: Update select to use state */}
                  <select
                    id="existing-group-select"
                    value={selectedExistingGroupId}
                    onChange={(e) => setSelectedExistingGroupId(e.target.value)}
                  >
                    <option value="">Select a group</option>
                    {existingGroups.map(group => (
                      <option key={group._id} value={group._id}>{group.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="modal-footer">
          {currentStep > 1 && (
            <button className="btn btn-secondary" onClick={() => setCurrentStep(currentStep - 1)}>
              Back
            </button>
          )}

          {currentStep < 3 ? (
            <button
              className="btn btn-primary"
              onClick={() => setCurrentStep(currentStep + 1)}
              disabled={currentStep === 1 && !file}
            >
              Next Step <ArrowRight size={16} />
            </button>
          ) : (
            <button
              className="btn btn-primary"
              onClick={handleImport}
              // Step 3: Update disabled condition
              disabled={
                (groupOption === "create" && !newGroupName) ||
                isImporting ||
                !hasRequiredMappings() ||
                (groupOption === "existing" && !selectedExistingGroupId)
              }
            >
              {isImporting ? "Importing..." : "Start Import"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ImportContactModal;