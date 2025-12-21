'use client'

import { useState, useEffect, useRef, useCallback } from 'react'

// Types
interface CheckResult {
  item_name: string
  success: boolean
  data: Record<string, unknown> | null
  error: string | null
  source_url: string
  source_type: string
  notes: string
}

interface ADUReport {
  address: string
  geocoded_coords: [number, number] | null
  timestamp: string
  checks: Record<string, CheckResult>
}

interface AddressSuggestion {
  display_name: string
  place_id: string
}

interface ADUConfig {
  propertyType: 'single-family' | 'duplex' | 'multifamily'
  aduType: 'detached-new' | 'attached-new' | 'conversion' | 'jadu'
  standards: 'city' | 'state'
  proposedSize: number
}

interface PreApprovedVendor {
  name: string
  plans: string[]
  sizes: string
  website?: string
  notes?: string
}

// Pre-approved ADU vendors in San Jose (as of 2024)
const PREAPPROVED_VENDORS: PreApprovedVendor[] = [
  { name: 'Abodu', plans: ['Abodu One', 'Abodu Two', 'Abodu Two Max'], sizes: '340-610 sq ft', website: 'https://abodu.com', notes: 'Prefab, quick install' },
  { name: 'Mayberry Workshop', plans: ['Studio', 'One Bedroom', 'Two Bedroom'], sizes: '532-900 sq ft', website: 'https://mayberryworkshop.com', notes: 'Local builder' },
  { name: 'Valley Home Builders', plans: ['Model A', 'Model B', 'Model C'], sizes: '400-1000 sq ft', notes: 'Custom options available' },
  { name: 'Acton ADU', plans: ['The Compact', 'The Classic'], sizes: '400-800 sq ft', website: 'https://actonadu.com' },
  { name: 'APEX Homes', plans: ['Studio Plus', 'Family Suite'], sizes: '500-1200 sq ft' },
  { name: 'Villa Homes', plans: ['Villa Studio', 'Villa One', 'Villa Two'], sizes: '450-850 sq ft', website: 'https://villahomes.com', notes: 'Full-service installation' },
  { name: 'prefabADU', plans: ['Studio', 'One Bed', 'Two Bed'], sizes: '400-750 sq ft', website: 'https://prefabadu.com' },
  { name: 'Cover', plans: ['Cover 350', 'Cover 500'], sizes: '350-500 sq ft', website: 'https://cover.build', notes: 'Factory-built, fast timeline' },
  { name: 'Cottage', plans: ['The Mini', 'The Standard'], sizes: '500-700 sq ft', website: 'https://cottage.us' },
  { name: 'LivingHomes', plans: ['AD1', 'AD2'], sizes: '450-800 sq ft', website: 'https://livinghomes.net' },
  { name: 'Connect Homes', plans: ['Model 1', 'Model 2'], sizes: '460-640 sq ft', website: 'https://connect-homes.com', notes: 'Modular design' },
  { name: 'Dvele', plans: ['ADU Series'], sizes: '500-1000 sq ft', website: 'https://dvele.com', notes: 'High-performance homes' },
]

// Constants
const CHECKLIST_PARTS = [
  { id: 1, title: 'Property Qualification', icon: '🏠' },
  { id: 2, title: 'Property Designations', icon: '📋' },
  { id: 3, title: 'Development Standards', icon: '📐' },
  { id: 4, title: 'Fire Safety', icon: '🔥' },
  { id: 5, title: 'Summary & Next Steps', icon: '✅' },
]

const EXAMPLE_ADDRESSES = [
  '1650 Blossom Hill Rd, San Jose, CA 95124',
  '201 S 4th St, San Jose, CA 95112',
  '5050 Almaden Expy, San Jose, CA 95118',
]

// Debounce hook
function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value)
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedValue(value), delay)
    return () => clearTimeout(handler)
  }, [value, delay])
  return debouncedValue
}

// ADU Size Calculator
function calculateMaxADUSize(
  lotSize: number,
  mainHomeSize: number,
  config: ADUConfig
): { maxSize: number; notes: string[] } {
  const notes: string[] = []
  let maxSize = 0

  if (config.standards === 'city') {
    if (config.aduType === 'jadu') {
      maxSize = 500
      notes.push('JADUs are limited to 500 sq ft')
    } else if (config.aduType === 'detached-new') {
      maxSize = lotSize >= 9000 ? 1200 : 1000
      notes.push(`Detached ADU on ${lotSize >= 9000 ? '≥9,000' : '<9,000'} sq ft lot`)
    } else if (config.aduType === 'attached-new') {
      const fiftyPercent = Math.floor(mainHomeSize * 0.5)
      const cap = lotSize >= 9000 ? 1200 : 1000
      maxSize = Math.min(fiftyPercent, cap)
      notes.push(`Attached ADU limited to 50% of main home (${mainHomeSize} sq ft) = ${fiftyPercent} sq ft`)
      notes.push(`Capped at ${cap} sq ft for lot size`)
    } else {
      maxSize = lotSize >= 9000 ? 1200 : 1000
    }
  } else {
    // State standards
    if (config.aduType === 'jadu') {
      maxSize = 500
      notes.push('JADUs are limited to 500 sq ft under state law')
    } else if (config.aduType === 'conversion') {
      maxSize = 0 // No limit for conversions
      notes.push('Conversions have no size limit - based on existing space')
      notes.push('Up to 150 sq ft may be added for ingress/egress')
    } else {
      maxSize = 800
      notes.push('State standards limit new ADUs to 800 sq ft')
    }
  }

  return { maxSize, notes }
}

// Pre-Approved ADU Eligibility Checker
function checkPreApprovedEligibility(
  report: ADUReport | null,
  manualInputs: { hasFireSprinklers: boolean | null }
): { eligible: boolean; reasons: string[]; benefits: string[] } {
  const reasons: string[] = []
  const benefits: string[] = []
  let eligible = true

  if (!report) {
    return { eligible: false, reasons: ['Property data not loaded'], benefits: [] }
  }

  // Check flood zone - must NOT be in flood zone
  const floodCheck = report.checks['flood_zone']
  if (floodCheck?.success === false || (floodCheck?.data && (floodCheck.data as Record<string, unknown>).in_flood_zone)) {
    eligible = false
    reasons.push('Property is in a flood zone')
  }

  // Check geohazard - must NOT be in geohazard zone
  const geoCheck = report.checks['geohazard']
  if (geoCheck?.success === false || (geoCheck?.data && (geoCheck.data as Record<string, unknown>).in_geohazard_zone)) {
    eligible = false
    reasons.push('Property is in a geohazard/landslide zone')
  }

  // Check WUI - must NOT be in Wildland-Urban Interface zone
  const wuiCheck = report.checks['wui_zone']
  if (wuiCheck?.success === false || (wuiCheck?.data && (wuiCheck.data as Record<string, unknown>).in_wui_zone)) {
    eligible = false
    reasons.push('Property is in a Wildland-Urban Interface (WUI) zone')
  }

  // Check code enforcement - must NOT have active violations
  const codeCheck = report.checks['code_enforcement']
  if (codeCheck?.success === false) {
    eligible = false
    reasons.push('Property has open code enforcement issues')
  }

  // If fire sprinklers are required (main home has them), may need variance
  if (manualInputs.hasFireSprinklers === true) {
    reasons.push('Main home has sprinklers - ADU must also have sprinklers (verify with vendor)')
  }

  // Add benefits if eligible
  if (eligible) {
    benefits.push('Same-day permit possible with complete documents')
    benefits.push('No plan modifications allowed (streamlined review)')
    benefits.push('Pre-reviewed structural and fire safety compliance')
    benefits.push('Reduced permit review time from weeks to days')
  }

  return { eligible, reasons, benefits }
}

// Main Component
export default function Home() {
  // State
  const [currentPart, setCurrentPart] = useState(0) // 0 = address entry, 1-5 = parts
  const [address, setAddress] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<ADUReport | null>(null)
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(-1)

  // ADU Configuration
  const [aduConfig, setAduConfig] = useState<ADUConfig>({
    propertyType: 'single-family',
    aduType: 'detached-new',
    standards: 'city',
    proposedSize: 800,
  })
  const [lotSize, setLotSize] = useState(6000)
  const [mainHomeSize, setMainHomeSize] = useState(1800)
  const [showVendorCatalog, setShowVendorCatalog] = useState(false)

  // Manual inputs for Part 4 & 5
  const [manualInputs, setManualInputs] = useState({
    addressVisible: null as boolean | null,
    hasFireSprinklers: null as boolean | null,
    treeRemoval: null as boolean | null,
    proposedAduSize: 800,
  })

  const inputRef = useRef<HTMLInputElement>(null)
  const suggestionsRef = useRef<HTMLDivElement>(null)
  const debouncedAddress = useDebounce(address, 300)

  // Fetch address suggestions
  const fetchSuggestions = useCallback(async (query: string) => {
    if (query.length < 3) {
      setSuggestions([])
      return
    }
    setLoadingSuggestions(true)
    try {
      const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY || '',
        },
        body: JSON.stringify({
          input: query,
          includedPrimaryTypes: ['street_address', 'subpremise', 'premise'],
          includedRegionCodes: ['us'],
          locationBias: {
            circle: { center: { latitude: 37.3382, longitude: -121.8863 }, radius: 20000.0 }
          }
        })
      })
      if (response.ok) {
        const data = await response.json()
        if (data.suggestions) {
          setSuggestions(data.suggestions.map((item: { placePrediction: { text: { text: string }, placeId: string } }) => ({
            display_name: item.placePrediction.text.text,
            place_id: item.placePrediction.placeId
          })))
          setShowSuggestions(true)
        }
      }
    } catch (err) {
      console.error('Failed to fetch suggestions:', err)
    } finally {
      setLoadingSuggestions(false)
    }
  }, [])

  useEffect(() => {
    if (debouncedAddress) fetchSuggestions(debouncedAddress)
    else { setSuggestions([]); setShowSuggestions(false) }
  }, [debouncedAddress, fetchSuggestions])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (suggestionsRef.current && !suggestionsRef.current.contains(event.target as Node) &&
          inputRef.current && !inputRef.current.contains(event.target as Node)) {
        setShowSuggestions(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleSelectSuggestion = (suggestion: AddressSuggestion) => {
    setAddress(suggestion.display_name)
    setShowSuggestions(false)
    setSuggestions([])
    setSelectedIndex(-1)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!showSuggestions || suggestions.length === 0) return
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        setSelectedIndex(prev => prev < suggestions.length - 1 ? prev + 1 : prev)
        break
      case 'ArrowUp':
        e.preventDefault()
        setSelectedIndex(prev => prev > 0 ? prev - 1 : -1)
        break
      case 'Enter':
        if (selectedIndex >= 0) {
          e.preventDefault()
          handleSelectSuggestion(suggestions[selectedIndex])
        }
        break
      case 'Escape':
        setShowSuggestions(false)
        break
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!address.trim()) return

    setLoading(true)
    setError(null)

    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || ''
      const response = await fetch(`${apiUrl}/api/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address }),
      })

      if (!response.ok) throw new Error(`API error: ${response.status}`)

      const data = await response.json()
      setReport(data)
      setCurrentPart(1) // Move to Part 1
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred')
    } finally {
      setLoading(false)
    }
  }

  const handleExampleClick = (addr: string) => {
    setAddress(addr)
    inputRef.current?.focus()
  }

  // Helper functions
  const getCheckStatus = (key: string): 'pass' | 'fail' | 'warning' | 'unknown' => {
    if (!report?.checks[key]) return 'unknown'
    const check = report.checks[key]
    if (check.success) return 'pass'
    if (check.source_type === 'manual') return 'warning'
    return 'fail'
  }

  const getCheckData = (key: string) => report?.checks[key]

  const aduSizeResult = calculateMaxADUSize(lotSize, mainHomeSize, aduConfig)
  const preApprovedEligibility = checkPreApprovedEligibility(report, manualInputs)

  // Render helpers
  const renderStatusIcon = (status: 'pass' | 'fail' | 'warning' | 'unknown') => {
    switch (status) {
      case 'pass': return <span className="status-icon pass">✓</span>
      case 'fail': return <span className="status-icon fail">✗</span>
      case 'warning': return <span className="status-icon warning">!</span>
      default: return <span className="status-icon unknown">?</span>
    }
  }

  const renderCheckItem = (
    number: number,
    title: string,
    description: string,
    checkKey: string,
    actionIfNo?: string
  ) => {
    const status = getCheckStatus(checkKey)
    const data = getCheckData(checkKey)

    return (
      <div className={`checklist-item ${status}`}>
        <div className="checklist-number">{number}</div>
        <div className="checklist-content">
          <div className="checklist-header">
            <h4>{title}</h4>
            {renderStatusIcon(status)}
          </div>
          <p className="checklist-description">{description}</p>
          {data?.notes && <p className="checklist-notes">{data.notes}</p>}
          {data?.data && (
            <div className="checklist-data">
              <pre>{JSON.stringify(data.data, null, 2)}</pre>
            </div>
          )}
          {status === 'fail' && actionIfNo && (
            <div className="checklist-action">
              <strong>Action Required:</strong> {actionIfNo}
            </div>
          )}
        </div>
      </div>
    )
  }

  // Landing page (Part 0)
  if (currentPart === 0) {
    return (
      <div className="page">
        <section className="hero">
          <div className="hero-content">
            <div className="hero-badge">San Jose ADU Universal Checklist</div>
            <h1 className="hero-title">
              Automate Your<br />
              <span className="gradient-text">ADU Eligibility Check</span>
            </h1>
            <p className="hero-subtitle">
              Complete the official 5-part ADU checklist in minutes instead of hours.
              We automatically verify 15+ requirements against city databases.
            </p>

            <form className="hero-search" onSubmit={handleSubmit}>
              <div className="search-input-wrapper">
                <div className="search-icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
                  </svg>
                </div>
                <div className="autocomplete-wrapper">
                  <input
                    ref={inputRef}
                    type="text"
                    placeholder="Enter your San Jose property address..."
                    value={address}
                    onChange={(e) => { setAddress(e.target.value); setSelectedIndex(-1) }}
                    onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                    onKeyDown={handleKeyDown}
                    disabled={loading}
                    autoComplete="off"
                    className="search-input"
                  />
                  {loadingSuggestions && (
                    <div className="autocomplete-loading"><div className="autocomplete-spinner" /></div>
                  )}
                  {showSuggestions && suggestions.length > 0 && (
                    <div ref={suggestionsRef} className="autocomplete-suggestions">
                      {suggestions.map((suggestion, index) => (
                        <div
                          key={suggestion.place_id}
                          className={`autocomplete-item ${index === selectedIndex ? 'selected' : ''}`}
                          onClick={() => handleSelectSuggestion(suggestion)}
                          onMouseEnter={() => setSelectedIndex(index)}
                        >
                          <span className="suggestion-icon">📍</span>
                          {suggestion.display_name}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <button type="submit" className="search-button" disabled={loading || !address.trim()}>
                  {loading ? <div className="button-spinner" /> : 'Start Checklist'}
                </button>
              </div>
            </form>

            {error && <div className="error-inline">{error}</div>}

            <div className="examples">
              <span className="examples-label">Try an example:</span>
              <div className="examples-list">
                {EXAMPLE_ADDRESSES.map((addr, i) => (
                  <button key={i} className="example-button" onClick={() => handleExampleClick(addr)}>
                    {addr.split(',')[0]}
                  </button>
                ))}
              </div>
            </div>

            {/* Checklist Preview */}
            <div className="checklist-preview">
              <h3>The 5-Part Official Checklist</h3>
              <div className="preview-parts">
                {CHECKLIST_PARTS.map((part) => (
                  <div key={part.id} className="preview-part">
                    <span className="part-icon">{part.icon}</span>
                    <span className="part-title">{part.title}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <footer className="footer">
          <div className="container">
            <p>Based on San Jose Bulletin #210 - ADU Universal Checklist</p>
            <p className="footer-disclaimer">
              This tool provides preliminary information only. Always verify with the City of San Jose.
            </p>
          </div>
        </footer>
      </div>
    )
  }

  // Loading state
  if (loading) {
    return (
      <div className="page">
        <div className="container">
          <div className="loading-card">
            <div className="spinner" />
            <h2>Analyzing Property...</h2>
            <p>Checking 15+ data sources for {address}</p>
            <p className="loading-subtext">This may take 15-30 seconds</p>
          </div>
        </div>
      </div>
    )
  }

  // Checklist Parts
  return (
    <div className="page checklist-page">
      {/* Progress Header */}
      <header className="checklist-header">
        <div className="container">
          <div className="header-top">
            <button className="back-button" onClick={() => setCurrentPart(0)}>
              ← New Address
            </button>
            <h1>{address}</h1>
          </div>
          <div className="progress-bar">
            {CHECKLIST_PARTS.map((part) => (
              <button
                key={part.id}
                className={`progress-step ${currentPart === part.id ? 'active' : ''} ${currentPart > part.id ? 'completed' : ''}`}
                onClick={() => setCurrentPart(part.id)}
              >
                <span className="step-icon">{part.icon}</span>
                <span className="step-title">{part.title}</span>
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="checklist-main">
        <div className="container">

          {/* PART 1: Property Qualification */}
          {currentPart === 1 && (
            <section className="checklist-section">
              <div className="section-header">
                <h2>Part 1: Does Your Property Qualify?</h2>
                <p>These are the basic requirements for building an ADU in San Jose.</p>
              </div>

              <div className="checklist-items">
                {renderCheckItem(
                  1,
                  'Is the property in San Jose?',
                  'ADUs must be within San Jose city limits.',
                  'in_san_jose',
                  'Please work with the appropriate jurisdiction for your property.'
                )}
                {renderCheckItem(
                  2,
                  'Is the main home permitted?',
                  'The property must have a legally-built main residence with approved permits.',
                  'permits',
                  'An ADU is not allowed without a permitted main residence. Email ZoningQuestions@sanjoseca.gov for help.'
                )}
                {renderCheckItem(
                  3,
                  'Are there active code enforcement issues?',
                  'Any active Code Enforcement complaints must be resolved before submitting ADU plans.',
                  'code_enforcement',
                  'Email BuildingCodeCompliance@sanjoseca.gov to resolve the issue.'
                )}
              </div>

              <div className="section-nav">
                <button className="nav-button secondary" onClick={() => setCurrentPart(0)}>
                  ← Back
                </button>
                <button className="nav-button primary" onClick={() => setCurrentPart(2)}>
                  Continue to Part 2 →
                </button>
              </div>
            </section>
          )}

          {/* PART 2: Property Designations */}
          {currentPart === 2 && (
            <section className="checklist-section">
              <div className="section-header">
                <h2>Part 2: Property Designations</h2>
                <p>These designations affect the design requirements for your ADU.</p>
              </div>

              <div className="checklist-items">
                {renderCheckItem(
                  4,
                  'Flood Zone Status',
                  'Properties in flood zones A, AE, AH, or AO have additional design requirements.',
                  'flood_zone',
                  'Your plans must follow flood zone design requirements in Bulletin #211.'
                )}
                {renderCheckItem(
                  5,
                  'Geohazards or Seismic Hazards',
                  'Properties in geohazard or landslide zones require Geologic Hazard Clearance.',
                  'geohazard',
                  'Visit the Public Works Geological Hazard webpage. Call 408-535-7802.'
                )}
                {renderCheckItem(
                  6,
                  'Historic Property',
                  'Properties on the Historic Resources Inventory have special design standards.',
                  'historic',
                  'If using City Standards, apply simplified design standards in Section 20.80.175(E).'
                )}
                {renderCheckItem(
                  7,
                  'Wildland-Urban Interface Zone (WUI)',
                  'Properties in WUI zones must comply with fire-resistant construction requirements.',
                  'wui_zone',
                  'Construction must comply with all WUI Fire Conformance Policy requirements.'
                )}
                {renderCheckItem(
                  8,
                  'Easements',
                  'Dedicated easements may restrict where you can build.',
                  'easements',
                  'Check your title report for easement requirements. No construction is typically allowed within easement areas.'
                )}
                {renderCheckItem(
                  9,
                  'Demolished Pool (Nonbuildable Area)',
                  'Former pool locations may require special foundation considerations.',
                  'demolished_pool',
                  'Include pool demolition documents or geotechnical report in your submittal.'
                )}
              </div>

              <div className="section-nav">
                <button className="nav-button secondary" onClick={() => setCurrentPart(1)}>
                  ← Part 1
                </button>
                <button className="nav-button primary" onClick={() => setCurrentPart(3)}>
                  Continue to Part 3 →
                </button>
              </div>
            </section>
          )}

          {/* PART 3: Development Standards */}
          {currentPart === 3 && (
            <section className="checklist-section">
              <div className="section-header">
                <h2>Part 3: Development Standards</h2>
                <p>Choose City or State standards and calculate your maximum ADU size.</p>
              </div>

              {/* Property Configuration */}
              <div className="config-card">
                <h3>Property Information</h3>
                <div className="config-grid">
                  <div className="config-field">
                    <label>Property Type</label>
                    <select
                      value={aduConfig.propertyType}
                      onChange={(e) => setAduConfig({ ...aduConfig, propertyType: e.target.value as ADUConfig['propertyType'] })}
                    >
                      <option value="single-family">Single-Family</option>
                      <option value="duplex">Duplex</option>
                      <option value="multifamily">Multifamily</option>
                    </select>
                  </div>
                  <div className="config-field">
                    <label>Lot Size (sq ft)</label>
                    <input
                      type="number"
                      value={lotSize}
                      onChange={(e) => setLotSize(Number(e.target.value))}
                    />
                  </div>
                  <div className="config-field">
                    <label>Main Home Size (sq ft)</label>
                    <input
                      type="number"
                      value={mainHomeSize}
                      onChange={(e) => setMainHomeSize(Number(e.target.value))}
                    />
                  </div>
                  <div className="config-field">
                    <label>ADU Type</label>
                    <select
                      value={aduConfig.aduType}
                      onChange={(e) => setAduConfig({ ...aduConfig, aduType: e.target.value as ADUConfig['aduType'] })}
                    >
                      <option value="detached-new">Detached (New Construction)</option>
                      <option value="attached-new">Attached (New Construction)</option>
                      <option value="conversion">Conversion (Existing Space)</option>
                      <option value="jadu">Junior ADU (JADU)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Standards Comparison */}
              <div className="standards-comparison">
                <h3>City vs State Standards</h3>
                <div className="comparison-table">
                  <div
                    className={`comparison-option ${aduConfig.standards === 'city' ? 'selected' : ''}`}
                    onClick={() => setAduConfig({ ...aduConfig, standards: 'city' })}
                  >
                    <div className="option-header">
                      <input type="radio" checked={aduConfig.standards === 'city'} readOnly />
                      <h4>City Standards</h4>
                    </div>
                    <ul>
                      <li><strong>Max Size:</strong> {lotSize >= 9000 ? '1,200' : '1,000'} sq ft</li>
                      <li><strong>Setbacks:</strong> 0 ft (1st floor), 4 ft (2nd floor)</li>
                      <li><strong>Height:</strong> 18-25 ft</li>
                      <li><strong>Rear Yard:</strong> Max 40% coverage</li>
                      <li><strong>Siting:</strong> Behind main home or 45 ft setback</li>
                      <li className="note">Must comply with historic property regulations if applicable</li>
                    </ul>
                  </div>
                  <div
                    className={`comparison-option ${aduConfig.standards === 'state' ? 'selected' : ''}`}
                    onClick={() => setAduConfig({ ...aduConfig, standards: 'state' })}
                  >
                    <div className="option-header">
                      <input type="radio" checked={aduConfig.standards === 'state'} readOnly />
                      <h4>State Standards</h4>
                    </div>
                    <ul>
                      <li><strong>Max Size:</strong> 800 sq ft (new), unlimited (conversion)</li>
                      <li><strong>Setbacks:</strong> 4 ft all sides</li>
                      <li><strong>Height:</strong> 18 ft (+2 ft for pitched roof)</li>
                      <li><strong>No rear yard limit</strong></li>
                      <li><strong>Front setback:</strong> May encroach if needed for 800 sf</li>
                      <li className="note">No historic property restrictions</li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Size Calculator Result */}
              <div className="calculator-result">
                <h3>Your Maximum ADU Size</h3>
                <div className="result-box">
                  <div className="result-size">
                    {aduSizeResult.maxSize > 0 ? (
                      <><span className="size-number">{aduSizeResult.maxSize.toLocaleString()}</span> sq ft</>
                    ) : (
                      <span>Based on existing space</span>
                    )}
                  </div>
                  <div className="result-notes">
                    {aduSizeResult.notes.map((note, i) => (
                      <p key={i}>• {note}</p>
                    ))}
                  </div>
                </div>

                {/* Proposed Size Input */}
                <div className="proposed-size">
                  <label>Your Proposed ADU Size (sq ft)</label>
                  <input
                    type="number"
                    value={aduConfig.proposedSize}
                    onChange={(e) => setAduConfig({ ...aduConfig, proposedSize: Number(e.target.value) })}
                  />
                  {aduSizeResult.maxSize > 0 && aduConfig.proposedSize > aduSizeResult.maxSize && (
                    <p className="size-warning">
                      ⚠️ Your proposed size exceeds the maximum of {aduSizeResult.maxSize} sq ft
                    </p>
                  )}
                  {aduConfig.proposedSize >= 750 && (
                    <p className="fee-notice">
                      💰 ADUs ≥750 sq ft require school and parkland impact fees
                    </p>
                  )}
                </div>
              </div>

              <div className="section-nav">
                <button className="nav-button secondary" onClick={() => setCurrentPart(2)}>
                  ← Part 2
                </button>
                <button className="nav-button primary" onClick={() => setCurrentPart(4)}>
                  Continue to Part 4 →
                </button>
              </div>
            </section>
          )}

          {/* PART 4: Fire Safety */}
          {currentPart === 4 && (
            <section className="checklist-section">
              <div className="section-header">
                <h2>Part 4: Fire Safety & Emergency Access</h2>
                <p>The Fire Bureau will review your plans for California Fire Code compliance.</p>
              </div>

              <div className="checklist-items">
                {/* Manual: Address Visibility */}
                <div className={`checklist-item ${manualInputs.addressVisible === null ? 'unknown' : manualInputs.addressVisible ? 'pass' : 'warning'}`}>
                  <div className="checklist-number">10</div>
                  <div className="checklist-content">
                    <div className="checklist-header">
                      <h4>ADU Address Visibility</h4>
                      {manualInputs.addressVisible !== null && renderStatusIcon(manualInputs.addressVisible ? 'pass' : 'warning')}
                    </div>
                    <p className="checklist-description">
                      Is the existing home address legible and visible from the street?
                    </p>
                    <div className="manual-input">
                      <button
                        className={manualInputs.addressVisible === true ? 'selected' : ''}
                        onClick={() => setManualInputs({ ...manualInputs, addressVisible: true })}
                      >Yes</button>
                      <button
                        className={manualInputs.addressVisible === false ? 'selected' : ''}
                        onClick={() => setManualInputs({ ...manualInputs, addressVisible: false })}
                      >No</button>
                    </div>
                    <p className="checklist-notes">
                      To obtain an ADU Address, complete Form #302-Address Assignment Request
                    </p>
                  </div>
                </div>

                {/* Automated: Fire access distance */}
                {renderCheckItem(
                  11,
                  'ADU Access Distance',
                  'Is the distance from street curb to farthest ADU side ≤200 feet along a 3-foot clear path?',
                  'fire_distances',
                  'You may need a Fire Variance. Call 408-535-7750 for information.'
                )}

                {/* Automated: Hydrant proximity */}
                {renderCheckItem(
                  12,
                  'Fire Hydrant Proximity',
                  'Is the farthest exterior wall of the ADU within 600 feet of a fire hydrant?',
                  'fire_hydrants',
                  'You may need a Fire Variance. Call 408-535-7750 for information.'
                )}

                {/* Manual: Water flow */}
                <div className="checklist-item warning">
                  <div className="checklist-number">13</div>
                  <div className="checklist-content">
                    <div className="checklist-header">
                      <h4>Hydrant Water Flow</h4>
                      <span className="status-icon warning">!</span>
                    </div>
                    <p className="checklist-description">
                      Is minimum flow of 1,000 gpm at 20 psi available at the closest hydrant?
                    </p>
                    <div className="action-required">
                      <strong>Action Required:</strong> Contact your water company to request this information.
                      Include &ldquo;ADU Water Flow Request&rdquo; in the subject line with:
                      <ul>
                        <li>Your name</li>
                        <li>Project address: {address}</li>
                        <li>Nearest cross street</li>
                      </ul>
                      <p><strong>Important:</strong> Submit the water company letter with your permit application.</p>
                    </div>
                  </div>
                </div>

                {/* Manual: Fire sprinklers */}
                <div className={`checklist-item ${manualInputs.hasFireSprinklers === null ? 'unknown' : 'pass'}`}>
                  <div className="checklist-number">14</div>
                  <div className="checklist-content">
                    <div className="checklist-header">
                      <h4>Fire Sprinklers in Main Residence</h4>
                      {manualInputs.hasFireSprinklers !== null && renderStatusIcon('pass')}
                    </div>
                    <p className="checklist-description">
                      Is the primary residence protected by fire sprinklers?
                    </p>
                    <div className="manual-input">
                      <button
                        className={manualInputs.hasFireSprinklers === true ? 'selected' : ''}
                        onClick={() => setManualInputs({ ...manualInputs, hasFireSprinklers: true })}
                      >Yes</button>
                      <button
                        className={manualInputs.hasFireSprinklers === false ? 'selected' : ''}
                        onClick={() => setManualInputs({ ...manualInputs, hasFireSprinklers: false })}
                      >No</button>
                    </div>
                    {manualInputs.hasFireSprinklers === true && (
                      <p className="checklist-notes warning-text">
                        ⚠️ If the main home has sprinklers, the ADU must also have a fire sprinkler system.
                      </p>
                    )}
                  </div>
                </div>

                {/* Conditional: Attached ADU sprinkler requirement */}
                {aduConfig.aduType === 'attached-new' && aduConfig.proposedSize > 500 && (
                  <div className="checklist-item warning">
                    <div className="checklist-number">15</div>
                    <div className="checklist-content">
                      <div className="checklist-header">
                        <h4>Attached ADU Sprinkler Requirement</h4>
                        <span className="status-icon warning">!</span>
                      </div>
                      <p className="checklist-description">
                        Your attached ADU is &gt;500 sq ft. If the combined floor area with the main unit exceeds 3,600 sq ft,
                        the entire house and ADU must be protected with a fire sprinkler system.
                      </p>
                      <div className="calculation">
                        <p>Main Home: {mainHomeSize.toLocaleString()} sq ft</p>
                        <p>Proposed ADU: {aduConfig.proposedSize.toLocaleString()} sq ft</p>
                        <p><strong>Total: {(mainHomeSize + aduConfig.proposedSize).toLocaleString()} sq ft</strong></p>
                        {mainHomeSize + aduConfig.proposedSize > 3600 ? (
                          <p className="warning-text">⚠️ Exceeds 3,600 sq ft - Sprinklers required for entire property</p>
                        ) : (
                          <p className="success-text">✓ Under 3,600 sq ft threshold</p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="section-nav">
                <button className="nav-button secondary" onClick={() => setCurrentPart(3)}>
                  ← Part 3
                </button>
                <button className="nav-button primary" onClick={() => setCurrentPart(5)}>
                  Continue to Summary →
                </button>
              </div>
            </section>
          )}

          {/* PART 5: Summary */}
          {currentPart === 5 && (
            <section className="checklist-section">
              <div className="section-header">
                <h2>Part 5: Summary & Next Steps</h2>
                <p>Review your checklist results and prepare for submission.</p>
              </div>

              {/* Pre-Approved ADU Fast Track Section */}
              <div className={`preapproved-section ${preApprovedEligibility.eligible ? 'eligible' : 'not-eligible'}`}>
                <div className="preapproved-header">
                  <div className="preapproved-icon">
                    {preApprovedEligibility.eligible ? '🚀' : '⚠️'}
                  </div>
                  <div className="preapproved-title">
                    <h3>Pre-Approved ADU Fast Track</h3>
                    <span className={`eligibility-badge ${preApprovedEligibility.eligible ? 'eligible' : 'not-eligible'}`}>
                      {preApprovedEligibility.eligible ? 'Eligible for Same-Day Permit' : 'Standard Review Required'}
                    </span>
                  </div>
                </div>

                <div className="preapproved-content">
                  {preApprovedEligibility.eligible ? (
                    <>
                      <p className="preapproved-description">
                        Your property qualifies for San Jose&apos;s Pre-Approved ADU Program. Choose from 21+ pre-approved
                        vendors and get your permit in as little as <strong>one day</strong> instead of weeks!
                      </p>
                      <div className="preapproved-benefits">
                        <h4>Benefits</h4>
                        <ul>
                          {preApprovedEligibility.benefits.map((benefit, i) => (
                            <li key={i}><span className="benefit-check">✓</span> {benefit}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="preapproved-stats">
                        <div className="stat">
                          <span className="stat-number">3,000+</span>
                          <span className="stat-label">Permits issued since 2019</span>
                        </div>
                        <div className="stat">
                          <span className="stat-number">1,451</span>
                          <span className="stat-label">ADUs completed</span>
                        </div>
                        <div className="stat">
                          <span className="stat-number">21</span>
                          <span className="stat-label">Pre-approved vendors</span>
                        </div>
                      </div>
                      <button
                        className="vendor-catalog-button"
                        onClick={() => setShowVendorCatalog(!showVendorCatalog)}
                      >
                        {showVendorCatalog ? 'Hide Vendor Catalog' : 'View Pre-Approved Vendors'} →
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="preapproved-description">
                        Your property has factors that require standard permit review. You can still build an ADU,
                        but the expedited pre-approved process is not available.
                      </p>
                      <div className="preapproved-reasons">
                        <h4>Reasons for Standard Review</h4>
                        <ul>
                          {preApprovedEligibility.reasons.map((reason, i) => (
                            <li key={i}><span className="reason-x">✗</span> {reason}</li>
                          ))}
                        </ul>
                      </div>
                      <p className="preapproved-note">
                        Contact ADU.Ally@sanjoseca.gov to discuss your options.
                      </p>
                    </>
                  )}
                </div>

                {/* Vendor Catalog */}
                {showVendorCatalog && preApprovedEligibility.eligible && (
                  <div className="vendor-catalog">
                    <h4>Pre-Approved ADU Vendors</h4>
                    <p className="catalog-note">
                      These vendors have plans pre-approved by San Jose. Choose one to streamline your permit process.
                    </p>
                    <div className="vendor-grid">
                      {PREAPPROVED_VENDORS.map((vendor, i) => (
                        <div key={i} className="vendor-card">
                          <div className="vendor-name">{vendor.name}</div>
                          <div className="vendor-sizes">{vendor.sizes}</div>
                          <div className="vendor-plans">
                            {vendor.plans.map((plan, j) => (
                              <span key={j} className="plan-tag">{plan}</span>
                            ))}
                          </div>
                          {vendor.notes && <div className="vendor-notes">{vendor.notes}</div>}
                          {vendor.website && (
                            <a
                              href={vendor.website}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="vendor-link"
                            >
                              Visit Website →
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="catalog-disclaimer">
                      <strong>Important:</strong> Modifications to pre-approved plans are not accepted for the expedited
                      review process. If you need customizations, standard permit review will be required.
                    </div>
                  </div>
                )}
              </div>

              {/* Miscellaneous Items */}
              <div className="misc-section">
                <h3>Miscellaneous Requirements</h3>

                {/* Tree Removal */}
                {renderCheckItem(
                  16,
                  'Tree Removal',
                  'Will construction require removal of an ordinance-size tree (38" circumference) or heritage tree?',
                  'tree_canopy',
                  'Visit www.sanjoseca.gov/TreePermit for tree removal permit requirements.'
                )}

                {/* Impact Fees */}
                <div className={`checklist-item ${aduConfig.proposedSize >= 750 ? 'warning' : 'pass'}`}>
                  <div className="checklist-number">17</div>
                  <div className="checklist-content">
                    <div className="checklist-header">
                      <h4>School & Parkland Impact Fees</h4>
                      {renderStatusIcon(aduConfig.proposedSize >= 750 ? 'warning' : 'pass')}
                    </div>
                    <p className="checklist-description">
                      ADUs ≥750 sq ft require school and parkland impact fees.
                    </p>
                    <div className="fee-status">
                      <p>Your proposed ADU size: <strong>{aduConfig.proposedSize.toLocaleString()} sq ft</strong></p>
                      {aduConfig.proposedSize >= 750 ? (
                        <p className="warning-text">
                          💰 Impact fees apply. Your building permit will not be issued until fees are paid.
                        </p>
                      ) : (
                        <p className="success-text">✓ No impact fees required (under 750 sq ft)</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Summary Card */}
              <div className="summary-card">
                <h3>Your ADU Project Summary</h3>
                <div className="summary-grid">
                  <div className="summary-item">
                    <span className="label">Property</span>
                    <span className="value">{address}</span>
                  </div>
                  <div className="summary-item">
                    <span className="label">Standards</span>
                    <span className="value">{aduConfig.standards === 'city' ? 'City' : 'State'} Development Standards</span>
                  </div>
                  <div className="summary-item">
                    <span className="label">ADU Type</span>
                    <span className="value">{aduConfig.aduType.replace('-', ' ').replace(/\b\w/g, l => l.toUpperCase())}</span>
                  </div>
                  <div className="summary-item">
                    <span className="label">Maximum Size</span>
                    <span className="value">{aduSizeResult.maxSize > 0 ? `${aduSizeResult.maxSize.toLocaleString()} sq ft` : 'Based on existing space'}</span>
                  </div>
                  <div className="summary-item">
                    <span className="label">Proposed Size</span>
                    <span className="value">{aduConfig.proposedSize.toLocaleString()} sq ft</span>
                  </div>
                  <div className="summary-item">
                    <span className="label">Impact Fees</span>
                    <span className="value">{aduConfig.proposedSize >= 750 ? 'Required' : 'Not Required'}</span>
                  </div>
                </div>
              </div>

              {/* Next Steps */}
              <div className="next-steps">
                <h3>Next Steps</h3>
                <ol>
                  <li>
                    <strong>Contact the ADU Ally</strong>
                    <p>Email ADU.Ally@sanjoseca.gov with your project address and site sketch for basic feedback.</p>
                  </li>
                  <li>
                    <strong>Request Water Flow Information</strong>
                    <p>Contact your water company for hydrant flow data (1,000 gpm at 20 psi).</p>
                  </li>
                  <li>
                    <strong>Prepare Your Submittal</strong>
                    <p>Review Bulletin #211-ADU Plan Requirements for complete plan requirements.</p>
                  </li>
                  <li>
                    <strong>Submit Your Application</strong>
                    <p>Visit www.sanjoseca.gov/ADUs for the ADU Plan Review process.</p>
                  </li>
                </ol>
              </div>

              {/* Resources */}
              <div className="resources">
                <h3>Helpful Resources</h3>
                <div className="resource-links">
                  <a href="https://www.sanjoseca.gov/ADUs" target="_blank" rel="noopener noreferrer">
                    San Jose ADU Information →
                  </a>
                  <a href="https://sjpermits.org" target="_blank" rel="noopener noreferrer">
                    SJPermits.org Property Lookup →
                  </a>
                  <a href="https://library.municode.com/ca/san_jose/codes/code_of_ordinances?nodeId=TIT20ZO_CH20.80am_onerereprst_PT2.75ACDWUN" target="_blank" rel="noopener noreferrer">
                    Municipal Code Chapter 20.80 →
                  </a>
                </div>
              </div>

              <div className="section-nav">
                <button className="nav-button secondary" onClick={() => setCurrentPart(4)}>
                  ← Part 4
                </button>
                <button className="nav-button primary" onClick={() => window.print()}>
                  🖨️ Print Checklist
                </button>
              </div>
            </section>
          )}
        </div>
      </main>

      <footer className="footer">
        <div className="container">
          <p>Based on San Jose Bulletin #210 - ADU Universal Checklist</p>
        </div>
      </footer>
    </div>
  )
}
