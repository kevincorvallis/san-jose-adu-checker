'use client'

import { useState, useEffect, useRef, useCallback } from 'react'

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

const SECTIONS = {
  'Property Qualification': ['in_san_jose', 'permits', 'code_enforcement'],
  'Property Designations': ['flood_zone', 'geohazard', 'historic', 'wui_zone', 'easements', 'demolished_pool'],
  'Parcel Geometry': ['lot_dimensions', 'building_footprints', 'zoning'],
  'Fire Safety': ['fire_hydrants', 'fire_distances'],
  'Other': ['tree_canopy', 'school_district'],
}

const EXAMPLE_ADDRESSES = [
  '1650 Blossom Hill Rd, San Jose, CA 95124',
  '201 S 4th St, San Jose, CA 95112',
  '5050 Almaden Expy, San Jose, CA 95118',
]

const FEATURES = [
  {
    icon: '🏠',
    title: 'Zoning Verification',
    description: 'Check if your property zoning allows ADU construction'
  },
  {
    icon: '🌊',
    title: 'Flood Zone Check',
    description: 'Identify flood hazard areas that may require special permits'
  },
  {
    icon: '🔥',
    title: 'Fire Safety',
    description: 'Verify fire hydrant access and safety distances'
  },
  {
    icon: '📐',
    title: 'Lot Analysis',
    description: 'Analyze lot dimensions and building footprint requirements'
  },
  {
    icon: '🏛️',
    title: 'Historic Districts',
    description: 'Check for historic preservation requirements'
  },
  {
    icon: '📋',
    title: 'Permit History',
    description: 'Review existing permits and code enforcement records'
  },
]

const DEMO_RESULTS: ADUReport = {
  address: '1650 Blossom Hill Rd, San Jose, CA 95124',
  geocoded_coords: [37.2520, -121.8863],
  timestamp: new Date().toISOString(),
  checks: {
    in_san_jose: {
      item_name: 'Within San Jose City Limits',
      success: true,
      data: { city: 'San Jose', county: 'Santa Clara' },
      error: null,
      source_url: '',
      source_type: 'api',
      notes: 'Property is within San Jose city boundaries'
    },
    zoning: {
      item_name: 'Zoning Classification',
      success: true,
      data: { zone: 'R-1-8', description: 'Single-Family Residence' },
      error: null,
      source_url: '',
      source_type: 'api',
      notes: 'ADUs are permitted in R-1-8 zones'
    },
    flood_zone: {
      item_name: 'Flood Zone Status',
      success: true,
      data: { zone: 'X', risk: 'Minimal' },
      error: null,
      source_url: '',
      source_type: 'api',
      notes: 'Not in a high-risk flood zone'
    },
    fire_hydrants: {
      item_name: 'Fire Hydrant Access',
      success: true,
      data: { nearest_hydrant: '150 ft', compliant: true },
      error: null,
      source_url: '',
      source_type: 'api',
      notes: 'Fire hydrant within required distance'
    },
    historic: {
      item_name: 'Historic District',
      success: true,
      data: { in_historic_district: false },
      error: null,
      source_url: '',
      source_type: 'api',
      notes: 'Property is not in a historic district'
    },
  }
}

function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value)

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedValue(value)
    }, delay)

    return () => {
      clearTimeout(handler)
    }
  }, [value, delay])

  return debouncedValue
}

export default function Home() {
  const [address, setAddress] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<ADUReport | null>(null)
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const [showDemo, setShowDemo] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const suggestionsRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)

  const debouncedAddress = useDebounce(address, 300)

  const fetchSuggestions = useCallback(async (query: string) => {
    if (query.length < 3) {
      setSuggestions([])
      return
    }

    setLoadingSuggestions(true)
    try {
      const response = await fetch(
        'https://places.googleapis.com/v1/places:autocomplete',
        {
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
              circle: {
                center: {
                  latitude: 37.3382,
                  longitude: -121.8863
                },
                radius: 20000.0
              }
            }
          })
        }
      )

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
    if (debouncedAddress) {
      fetchSuggestions(debouncedAddress)
    } else {
      setSuggestions([])
      setShowSuggestions(false)
    }
  }, [debouncedAddress, fetchSuggestions])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        suggestionsRef.current &&
        !suggestionsRef.current.contains(event.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(event.target as Node)
      ) {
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
        setSelectedIndex(prev =>
          prev < suggestions.length - 1 ? prev + 1 : prev
        )
        break
      case 'ArrowUp':
        e.preventDefault()
        setSelectedIndex(prev => prev > 0 ? prev - 1 : -1)
        break
      case 'Enter':
        if (selectedIndex >= 0 && selectedIndex < suggestions.length) {
          e.preventDefault()
          handleSelectSuggestion(suggestions[selectedIndex])
        }
        break
      case 'Escape':
        setShowSuggestions(false)
        setSelectedIndex(-1)
        break
    }
  }

  const handleExampleClick = (exampleAddress: string) => {
    setAddress(exampleAddress)
    setShowDemo(false)
    setReport(null)
    inputRef.current?.focus()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!address.trim()) return

    setLoading(true)
    setError(null)
    setReport(null)
    setShowDemo(false)

    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || ''
      const response = await fetch(`${apiUrl}/api/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address }),
      })

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`)
      }

      const data = await response.json()
      setReport(data)

      // Scroll to results
      setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth' })
      }, 100)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred')
    } finally {
      setLoading(false)
    }
  }

  const handleViewDemo = () => {
    setShowDemo(true)
    setReport(null)
    setTimeout(() => {
      resultsRef.current?.scrollIntoView({ behavior: 'smooth' })
    }, 100)
  }

  const getStatusCounts = (reportData: ADUReport) => {
    const checks = Object.values(reportData.checks)
    return {
      success: checks.filter(c => c.success && c.source_type !== 'manual').length,
      failed: checks.filter(c => !c.success && c.source_type !== 'manual').length,
      manual: checks.filter(c => c.source_type === 'manual' || c.source_type === 'scrape').length,
    }
  }

  const renderCheckItem = (key: string, check: CheckResult) => {
    const statusClass = check.success ? 'success' : check.source_type === 'manual' ? 'warning' : 'failed'
    const statusText = check.success ? 'OK' : check.source_type === 'manual' ? 'Manual' : 'Fail'
    const statusBadgeClass = check.success ? 'ok' : check.source_type === 'manual' ? 'manual' : 'fail'

    return (
      <div key={key} className={`check-item ${statusClass}`}>
        <div className="check-header">
          <span className="check-title">{check.item_name}</span>
          <span className={`check-status ${statusBadgeClass}`}>{statusText}</span>
        </div>
        {check.data && (
          <div className="check-data">
            <pre>{JSON.stringify(check.data, null, 2)}</pre>
          </div>
        )}
        {check.error && (
          <div className="check-details" style={{ color: '#991b1b' }}>
            {check.error}
          </div>
        )}
        {check.notes && (
          <div className="check-details">{check.notes}</div>
        )}
        {check.source_url && (
          <div className="check-source">
            Source: {check.source_type}
            <> &middot; <a href={check.source_url} target="_blank" rel="noopener noreferrer">View source</a></>
          </div>
        )}
      </div>
    )
  }

  const displayReport = showDemo ? DEMO_RESULTS : report
  const counts = displayReport ? getStatusCounts(displayReport) : { success: 0, failed: 0, manual: 0 }

  return (
    <div className="page">
      {/* Hero Section */}
      <section className="hero">
        <div className="hero-content">
          <div className="hero-badge">San Jose, California</div>
          <h1 className="hero-title">
            Check Your Property&apos;s<br />
            <span className="gradient-text">ADU Eligibility</span>
          </h1>
          <p className="hero-subtitle">
            Instantly verify if your San Jose property qualifies for an Accessory Dwelling Unit.
            We check zoning, flood zones, fire safety, and 15+ requirements in seconds.
          </p>

          {/* Search Form */}
          <form className="hero-search" onSubmit={handleSubmit}>
            <div className="search-input-wrapper">
              <div className="search-icon">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8"/>
                  <path d="m21 21-4.35-4.35"/>
                </svg>
              </div>
              <div className="autocomplete-wrapper">
                <input
                  ref={inputRef}
                  type="text"
                  id="address"
                  placeholder="Enter a San Jose address..."
                  value={address}
                  onChange={(e) => {
                    setAddress(e.target.value)
                    setSelectedIndex(-1)
                  }}
                  onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                  onKeyDown={handleKeyDown}
                  disabled={loading}
                  autoComplete="off"
                  className="search-input"
                />
                {loadingSuggestions && (
                  <div className="autocomplete-loading">
                    <div className="autocomplete-spinner" />
                  </div>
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
                {loading ? (
                  <div className="button-spinner" />
                ) : (
                  'Check Property'
                )}
              </button>
            </div>
          </form>

          {/* Example Addresses */}
          <div className="examples">
            <span className="examples-label">Try an example:</span>
            <div className="examples-list">
              {EXAMPLE_ADDRESSES.map((addr, i) => (
                <button
                  key={i}
                  className="example-button"
                  onClick={() => handleExampleClick(addr)}
                >
                  {addr.split(',')[0]}
                </button>
              ))}
            </div>
          </div>

          {/* Demo Button */}
          <button className="demo-button" onClick={handleViewDemo}>
            <span className="demo-icon">▶</span>
            View Demo Report
          </button>
        </div>

        {/* Hero Visual */}
        <div className="hero-visual">
          <div className="hero-card">
            <div className="card-header">
              <div className="card-dots">
                <span></span><span></span><span></span>
              </div>
              <span className="card-title">ADU Report Preview</span>
            </div>
            <div className="card-content">
              <div className="preview-item success">
                <span className="preview-icon">✓</span>
                <span>Zoning: R-1-8 (Allowed)</span>
              </div>
              <div className="preview-item success">
                <span className="preview-icon">✓</span>
                <span>Not in Flood Zone</span>
              </div>
              <div className="preview-item success">
                <span className="preview-icon">✓</span>
                <span>Fire Hydrant: 150ft</span>
              </div>
              <div className="preview-item warning">
                <span className="preview-icon">!</span>
                <span>Historic Review Needed</span>
              </div>
              <div className="preview-item success">
                <span className="preview-icon">✓</span>
                <span>Lot Size: 6,500 sq ft</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Error Message */}
      {error && (
        <div className="container">
          <div className="error-message">
            <strong>Error:</strong> {error}
          </div>
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div className="container" ref={resultsRef}>
          <div className="results">
            <div className="loading">
              <div className="spinner" />
              <p>Checking property against ADU requirements...</p>
              <p className="loading-subtext">
                Querying 15+ data sources. This may take 15-30 seconds.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Results Section */}
      {displayReport && !loading && (
        <div className="container" ref={resultsRef}>
          {showDemo && (
            <div className="demo-banner">
              <span className="demo-banner-icon">👀</span>
              <span>This is a demo report. Enter an address above to check a real property.</span>
            </div>
          )}
          <div className="results">
            <div className="results-header">
              <div>
                <h2>Results for {displayReport.address}</h2>
                {displayReport.geocoded_coords && (
                  <div className="coords">
                    📍 {displayReport.geocoded_coords[0].toFixed(6)}, {displayReport.geocoded_coords[1].toFixed(6)}
                  </div>
                )}
              </div>
              <div className="results-summary">
                <span className="summary-badge success">{counts.success} Passed</span>
                <span className="summary-badge error">{counts.failed} Failed</span>
                <span className="summary-badge warning">{counts.manual} Manual</span>
              </div>
            </div>

            {showDemo ? (
              // Demo shows flat list
              <div className="check-list">
                {Object.entries(displayReport.checks).map(([key, check]) =>
                  renderCheckItem(key, check)
                )}
              </div>
            ) : (
              // Real results show sections
              Object.entries(SECTIONS).map(([sectionName, keys]) => (
                <div key={sectionName}>
                  <h3 className="section-title">{sectionName}</h3>
                  <div className="check-list">
                    {keys.map(key =>
                      displayReport.checks[key] && renderCheckItem(key, displayReport.checks[key])
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Features Section */}
      {!report && !loading && !showDemo && (
        <>
          <section className="features">
            <div className="container">
              <h2 className="section-heading">What We Check</h2>
              <p className="section-description">
                Our comprehensive analysis covers all major ADU requirements for San Jose properties
              </p>
              <div className="features-grid">
                {FEATURES.map((feature, i) => (
                  <div key={i} className="feature-card">
                    <div className="feature-icon">{feature.icon}</div>
                    <h3 className="feature-title">{feature.title}</h3>
                    <p className="feature-description">{feature.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* How It Works */}
          <section className="how-it-works">
            <div className="container">
              <h2 className="section-heading">How It Works</h2>
              <div className="steps">
                <div className="step">
                  <div className="step-number">1</div>
                  <h3>Enter Address</h3>
                  <p>Type any San Jose residential address. Our smart search helps you find it quickly.</p>
                </div>
                <div className="step-arrow">→</div>
                <div className="step">
                  <div className="step-number">2</div>
                  <h3>Automated Analysis</h3>
                  <p>We query 15+ city databases, GIS systems, and public records in real-time.</p>
                </div>
                <div className="step-arrow">→</div>
                <div className="step">
                  <div className="step-number">3</div>
                  <h3>Get Your Report</h3>
                  <p>Receive a detailed breakdown of all ADU requirements and potential issues.</p>
                </div>
              </div>
            </div>
          </section>

          {/* CTA Section */}
          <section className="cta">
            <div className="container">
              <h2>Ready to Check Your Property?</h2>
              <p>Enter your address above to get started — it&apos;s free and takes less than a minute.</p>
              <button className="cta-button" onClick={() => inputRef.current?.focus()}>
                Check My Property
              </button>
            </div>
          </section>
        </>
      )}

      {/* Footer */}
      <footer className="footer">
        <div className="container">
          <p>San Jose ADU Checker — Data sourced from City of San Jose open data portals</p>
          <p className="footer-disclaimer">
            This tool provides preliminary information only and is not a substitute for professional consultation.
          </p>
        </div>
      </footer>
    </div>
  )
}
