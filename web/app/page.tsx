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

// Pre-approved ADU vendors
const PREAPPROVED_VENDORS: PreApprovedVendor[] = [
  { name: 'Abodu', plans: ['Abodu One', 'Abodu Two', 'Abodu Two Max'], sizes: '340-610 sq ft', website: 'https://abodu.com', notes: 'Prefab, quick install' },
  { name: 'Mayberry Workshop', plans: ['Studio', 'One Bedroom', 'Two Bedroom'], sizes: '532-900 sq ft', website: 'https://mayberryworkshop.com', notes: 'Local builder' },
  { name: 'Villa Homes', plans: ['Villa Studio', 'Villa One', 'Villa Two'], sizes: '450-850 sq ft', website: 'https://villahomes.com', notes: 'Full-service' },
  { name: 'Acton ADU', plans: ['The Compact', 'The Classic'], sizes: '400-800 sq ft', website: 'https://actonadu.com' },
  { name: 'Cover', plans: ['Cover 350', 'Cover 500'], sizes: '350-500 sq ft', website: 'https://cover.build', notes: 'Factory-built' },
  { name: 'Cottage', plans: ['The Mini', 'The Standard'], sizes: '500-700 sq ft', website: 'https://cottage.us' },
]

// Question definitions for TurboTax-style flow
interface Question {
  id: string
  title: string
  subtitle: string
  helpTitle: string
  helpContent: string[]
  checkKey?: string
  inputType: 'auto' | 'yesno' | 'select' | 'number' | 'radio-cards'
  options?: { value: string; label: string; description?: string }[]
}

// Loading steps shown during API call
const LOADING_STEPS = [
  { label: 'Finding your property', icon: '📍' },
  { label: 'Checking permit records', icon: '📋' },
  { label: 'Reviewing zoning data', icon: '🏗️' },
  { label: 'Analyzing hazard zones', icon: '🗺️' },
  { label: 'Preparing your report', icon: '✨' },
]

const QUESTIONS: Question[] = [
  // Part 1: Property Qualification
  {
    id: 'in_san_jose',
    title: "First, let's confirm your property is in San Jose",
    subtitle: "We'll verify this automatically using your address.",
    helpTitle: 'Why this matters',
    helpContent: [
      'ADU regulations vary by city.',
      'San Jose has specific pre-approved ADU vendors that can get you a same-day permit.',
      "We'll check city boundaries automatically.",
    ],
    checkKey: 'in_san_jose',
    inputType: 'auto',
  },
  {
    id: 'permits',
    title: 'Is your main home legally permitted?',
    subtitle: "We're checking if your property has approved building permits on file.",
    helpTitle: 'What we look for',
    helpContent: [
      'Your property needs a legally-built main residence.',
      'We check the city permit database automatically.',
      "If there's an issue, you may need to resolve it before building an ADU.",
    ],
    checkKey: 'permits',
    inputType: 'auto',
  },
  {
    id: 'code_enforcement',
    title: 'Any active code violations?',
    subtitle: "We're checking for open code enforcement cases on your property.",
    helpTitle: 'Good to know',
    helpContent: [
      'Active violations must be resolved before submitting ADU plans.',
      'This is checked automatically against city records.',
      'Most properties have no issues here.',
    ],
    checkKey: 'code_enforcement',
    inputType: 'auto',
  },
  // Part 2: Property Designations
  {
    id: 'flood_zone',
    title: "Let's check your flood zone status",
    subtitle: 'Properties in certain flood zones have additional design requirements.',
    helpTitle: 'Flood zone impact',
    helpContent: [
      'Zones A, AE, AH, or AO require special design considerations.',
      'This affects foundation and elevation requirements.',
      'You can still build an ADU, but plans must comply with Bulletin #211.',
    ],
    checkKey: 'flood_zone',
    inputType: 'auto',
  },
  {
    id: 'geohazard',
    title: 'Checking for geological hazards',
    subtitle: "We're verifying if your property is in a geohazard or landslide zone.",
    helpTitle: 'What this means',
    helpContent: [
      'Properties in these zones need Geologic Hazard Clearance.',
      'This is important for structural safety.',
      'Contact Public Works at 408-535-7802 if flagged.',
    ],
    checkKey: 'geohazard',
    inputType: 'auto',
  },
  {
    id: 'wui_zone',
    title: 'Wildfire risk assessment',
    subtitle: 'Checking if your property is in a Wildland-Urban Interface zone.',
    helpTitle: 'WUI requirements',
    helpContent: [
      'WUI zones require fire-resistant construction materials.',
      'This affects siding, roofing, and vent specifications.',
      'Your contractor will need to follow WUI Fire Conformance Policy.',
    ],
    checkKey: 'wui_zone',
    inputType: 'auto',
  },
  {
    id: 'historic',
    title: 'Historic property check',
    subtitle: "We're checking if your home is on the Historic Resources Inventory.",
    helpTitle: 'Historic properties',
    helpContent: [
      'Historic homes have special design standards.',
      'You may need to use Section 20.80.175(E) simplified standards.',
      "This doesn't prevent an ADU, just affects design options.",
    ],
    checkKey: 'historic',
    inputType: 'auto',
  },
  // Part 3: Your ADU Plans
  {
    id: 'property_type',
    title: 'What type of property do you have?',
    subtitle: 'This helps us calculate your ADU options.',
    helpTitle: 'Why we ask',
    helpContent: [
      'Single-family homes have the most ADU flexibility.',
      'Duplexes and multifamily have different rules.',
      'Most San Jose ADUs are on single-family lots.',
    ],
    inputType: 'radio-cards',
    options: [
      { value: 'single-family', label: 'Single-Family Home', description: 'One main residence on the lot' },
      { value: 'duplex', label: 'Duplex', description: 'Two units on the lot' },
      { value: 'multifamily', label: 'Multifamily', description: 'Three or more units' },
    ],
  },
  {
    id: 'lot_size',
    title: "What's your lot size?",
    subtitle: 'You can find this on your property tax statement or title report.',
    helpTitle: 'How lot size affects your ADU',
    helpContent: [
      'Lots under 9,000 sq ft: max ADU is 1,000 sq ft',
      'Lots 9,000+ sq ft: max ADU is 1,200 sq ft',
      "If you're unsure, 6,000 sq ft is a typical San Jose lot.",
    ],
    inputType: 'number',
  },
  {
    id: 'main_home_size',
    title: 'How big is your main home?',
    subtitle: 'The living area in square feet (not including garage).',
    helpTitle: 'Why this matters',
    helpContent: [
      'Attached ADUs are limited to 50% of main home size.',
      'This helps us calculate your maximum ADU size.',
      'Check your property records if unsure.',
    ],
    inputType: 'number',
  },
  {
    id: 'adu_type',
    title: 'What type of ADU are you considering?',
    subtitle: 'Each type has different size limits and requirements.',
    helpTitle: 'ADU types explained',
    helpContent: [
      'Detached: Separate building in your backyard',
      'Attached: Added onto your existing home',
      'Conversion: Transform existing space (garage, basement)',
      'JADU: Small unit within your home (max 500 sq ft)',
    ],
    inputType: 'radio-cards',
    options: [
      { value: 'detached-new', label: 'Detached ADU', description: 'New standalone building' },
      { value: 'attached-new', label: 'Attached ADU', description: 'Addition to main home' },
      { value: 'conversion', label: 'Conversion', description: 'Convert existing space' },
      { value: 'jadu', label: 'Junior ADU', description: 'Within main home, max 500 sq ft' },
    ],
  },
  {
    id: 'standards',
    title: 'City or State development standards?',
    subtitle: 'This is an important choice that affects your ADU size and placement.',
    helpTitle: 'Key differences',
    helpContent: [
      'City: Larger ADUs (up to 1,200 sq ft), but more placement rules',
      'State: Smaller ADUs (800 sq ft max), but more flexible placement',
      'Most homeowners choose City standards for larger units.',
    ],
    inputType: 'radio-cards',
    options: [
      { value: 'city', label: 'City Standards', description: 'Up to 1,200 sq ft, specific setbacks' },
      { value: 'state', label: 'State Standards', description: 'Up to 800 sq ft, flexible placement' },
    ],
  },
  {
    id: 'proposed_size',
    title: 'What size ADU are you thinking?',
    subtitle: "Enter your ideal size and we'll check if it's allowed.",
    helpTitle: 'Size considerations',
    helpContent: [
      'ADUs under 750 sq ft avoid impact fees.',
      "We'll show your maximum allowed size on the next screen.",
      'You can always build smaller than the max.',
    ],
    inputType: 'number',
  },
  // Part 4: Fire Safety
  {
    id: 'address_visible',
    title: 'Is your home address clearly visible from the street?',
    subtitle: 'Fire safety requires emergency responders to find your property quickly.',
    helpTitle: 'Address requirements',
    helpContent: [
      'Numbers should be at least 4 inches tall.',
      'Must be visible from the street day and night.',
      "If not, you'll need Form #302-Address Assignment Request.",
    ],
    inputType: 'yesno',
  },
  {
    id: 'fire_sprinklers',
    title: 'Does your main home have fire sprinklers?',
    subtitle: 'This affects whether your ADU needs sprinklers too.',
    helpTitle: 'Sprinkler rules',
    helpContent: [
      'If your main home has sprinklers, your ADU must too.',
      'Most older homes do not have sprinklers.',
      'Sprinklers add cost but may reduce insurance premiums.',
    ],
    inputType: 'yesno',
  },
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
  aduType: string,
  standards: string
): { maxSize: number; notes: string[] } {
  const notes: string[] = []
  let maxSize = 0

  if (standards === 'city') {
    if (aduType === 'jadu') {
      maxSize = 500
      notes.push('JADUs are limited to 500 sq ft')
    } else if (aduType === 'detached-new') {
      maxSize = lotSize >= 9000 ? 1200 : 1000
      notes.push(`Based on your ${lotSize.toLocaleString()} sq ft lot`)
    } else if (aduType === 'attached-new') {
      const fiftyPercent = Math.floor(mainHomeSize * 0.5)
      const cap = lotSize >= 9000 ? 1200 : 1000
      maxSize = Math.min(fiftyPercent, cap)
      notes.push(`50% of your ${mainHomeSize.toLocaleString()} sq ft home = ${fiftyPercent} sq ft`)
      if (fiftyPercent > cap) notes.push(`Capped at ${cap} sq ft for your lot size`)
    } else {
      maxSize = lotSize >= 9000 ? 1200 : 1000
    }
  } else {
    if (aduType === 'jadu') {
      maxSize = 500
    } else if (aduType === 'conversion') {
      maxSize = 0
      notes.push('Conversions have no size limit - based on existing space')
    } else {
      maxSize = 800
      notes.push('State standards limit new ADUs to 800 sq ft')
    }
  }

  return { maxSize, notes }
}

// Pre-approved eligibility checker
function checkPreApprovedEligibility(report: ADUReport | null): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = []
  let eligible = true

  if (!report) return { eligible: false, reasons: ['Property data not loaded'] }

  const floodCheck = report.checks['flood_zone']
  if (floodCheck?.success === false) {
    eligible = false
    reasons.push('Property is in a flood zone')
  }

  const geoCheck = report.checks['geohazard']
  if (geoCheck?.success === false) {
    eligible = false
    reasons.push('Property is in a geohazard zone')
  }

  const wuiCheck = report.checks['wui_zone']
  if (wuiCheck?.success === false) {
    eligible = false
    reasons.push('Property is in a WUI fire zone')
  }

  const codeCheck = report.checks['code_enforcement']
  if (codeCheck?.success === false) {
    eligible = false
    reasons.push('Has open code enforcement issues')
  }

  return { eligible, reasons }
}

// Main Component
export default function Home() {
  // Flow state
  const [step, setStep] = useState<'landing' | 'loading' | 'questions' | 'results'>('landing')
  const [currentQuestion, setCurrentQuestion] = useState(0)
  const [showCelebration, setShowCelebration] = useState(false)
  const [celebrationMessage, setCelebrationMessage] = useState('')
  const [loadingStep, setLoadingStep] = useState(0)

  // Address state
  const [address, setAddress] = useState('')
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(-1)

  // Report state
  const [report, setReport] = useState<ADUReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  // User answers
  const [answers, setAnswers] = useState<Record<string, string | number | boolean | null>>({
    property_type: 'single-family',
    lot_size: 6000,
    main_home_size: 1800,
    adu_type: 'detached-new',
    standards: 'city',
    proposed_size: 800,
    address_visible: null,
    fire_sprinklers: null,
  })

  const [showVendorCatalog, setShowVendorCatalog] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const suggestionsRef = useRef<HTMLDivElement>(null)
  const debouncedAddress = useDebounce(address, 300)

  // Fetch suggestions - try Google Places first, fallback to OpenStreetMap
  const fetchSuggestions = useCallback(async (query: string) => {
    if (query.length < 3) {
      setSuggestions([])
      return
    }
    setLoadingSuggestions(true)

    const googleApiKey = process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY

    // Try Google Places API if key is available
    if (googleApiKey) {
      try {
        const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': googleApiKey,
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
          if (data.suggestions && data.suggestions.length > 0) {
            setSuggestions(data.suggestions.map((item: { placePrediction: { text: { text: string }, placeId: string } }) => ({
              display_name: item.placePrediction.text.text,
              place_id: item.placePrediction.placeId
            })))
            setShowSuggestions(true)
            setLoadingSuggestions(false)
            return
          }
        } else {
          console.warn('Google Places API error:', response.status)
        }
      } catch (err) {
        console.warn('Google Places API failed, trying fallback:', err)
      }
    }

    // Fallback to OpenStreetMap Nominatim
    try {
      const params = new URLSearchParams({
        q: query + ', San Jose, CA',
        format: 'json',
        addressdetails: '1',
        limit: '5',
        countrycodes: 'us',
        viewbox: '-122.1,37.5,-121.7,37.1',
        bounded: '1'
      })
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: { 'User-Agent': 'ADUCheck/1.0' }
      })

      if (response.ok) {
        const data = await response.json()
        if (data && data.length > 0) {
          setSuggestions(data.map((item: { display_name: string; place_id: string }) => ({
            display_name: item.display_name,
            place_id: item.place_id.toString()
          })))
          setShowSuggestions(true)
        } else {
          setSuggestions([])
        }
      }
    } catch (err) {
      console.error('Address lookup failed:', err)
      setSuggestions([])
    } finally {
      setLoadingSuggestions(false)
    }
  }, [])

  useEffect(() => {
    if (debouncedAddress) fetchSuggestions(debouncedAddress)
    else { setSuggestions([]); setShowSuggestions(false) }
  }, [debouncedAddress, fetchSuggestions])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (suggestionsRef.current && !suggestionsRef.current.contains(e.target as Node) &&
          inputRef.current && !inputRef.current.contains(e.target as Node)) {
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
        setSelectedIndex(prev => Math.min(prev + 1, suggestions.length - 1))
        break
      case 'ArrowUp':
        e.preventDefault()
        setSelectedIndex(prev => Math.max(prev - 1, -1))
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

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!address.trim()) return

    setStep('loading')
    setLoadingStep(0)
    setError(null)

    // Animate through loading steps
    const stepTimers = [
      setTimeout(() => setLoadingStep(1), 800),
      setTimeout(() => setLoadingStep(2), 2000),
      setTimeout(() => setLoadingStep(3), 3500),
      setTimeout(() => setLoadingStep(4), 5000),
    ]

    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || ''
      const response = await fetch(`${apiUrl}/api/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address }),
      })

      if (!response.ok) throw new Error(`API error: ${response.status}`)

      const data = await response.json()

      // Clear timers and complete loading
      stepTimers.forEach(t => clearTimeout(t))
      setLoadingStep(5) // All complete

      // Brief pause to show completion, then proceed
      setTimeout(() => {
        setReport(data)
        setCurrentQuestion(0)
        setStep('questions')
      }, 500)
    } catch (err) {
      stepTimers.forEach(t => clearTimeout(t))
      setError(err instanceof Error ? err.message : 'An error occurred')
      setStep('landing')
    }
  }

  const getCheckStatus = (key: string): boolean | null => {
    if (!report?.checks[key]) return null
    return report.checks[key].success
  }

  const currentQ = QUESTIONS[currentQuestion]
  const progress = ((currentQuestion + 1) / QUESTIONS.length) * 100

  const handleNext = () => {
    // Check for section completion celebrations
    // Part 1 ends at index 2, Part 2 at 6, Part 3 at 12, Part 4 at 14 (last)
    const sectionBreaks = [2, 6, 12] // End of each section (except last)
    if (sectionBreaks.includes(currentQuestion)) {
      const messages = [
        "Great! Your property qualifies. Let's check a few more things.",
        "Perfect! No major designation issues. Now let's plan your ADU.",
        "Excellent! Your ADU configuration looks good.",
      ]
      const nextQuestion = currentQuestion + 1
      setCelebrationMessage(messages[sectionBreaks.indexOf(currentQuestion)])
      setShowCelebration(true)
      setTimeout(() => {
        setShowCelebration(false)
        if (nextQuestion < QUESTIONS.length) {
          setCurrentQuestion(nextQuestion)
        } else {
          setStep('results')
        }
      }, 2000)
    } else if (currentQuestion < QUESTIONS.length - 1) {
      setCurrentQuestion(currentQuestion + 1)
    } else {
      setStep('results')
    }
  }

  const handleBack = () => {
    if (currentQuestion > 0) {
      setCurrentQuestion(currentQuestion - 1)
    } else {
      setStep('landing')
    }
  }

  const handleAnswer = (value: string | number | boolean) => {
    setAnswers(prev => ({ ...prev, [currentQ.id]: value }))
  }

  const canContinue = () => {
    if (currentQ.inputType === 'auto') return true
    if (currentQ.inputType === 'yesno') return answers[currentQ.id] !== null
    if (currentQ.inputType === 'number') return typeof answers[currentQ.id] === 'number' && (answers[currentQ.id] as number) > 0
    if (currentQ.inputType === 'radio-cards' || currentQ.inputType === 'select') return answers[currentQ.id] !== undefined
    return true
  }

  const aduCalc = calculateMaxADUSize(
    answers.lot_size as number,
    answers.main_home_size as number,
    answers.adu_type as string,
    answers.standards as string
  )

  const preApproved = checkPreApprovedEligibility(report)

  // Get section name for progress
  const getSectionName = () => {
    if (currentQuestion < 3) return 'Property Qualification'
    if (currentQuestion < 7) return 'Property Designations'
    if (currentQuestion < 13) return 'Your ADU Plans'
    return 'Fire Safety'
  }

  // ============ RENDER ============

  // Landing Page
  if (step === 'landing') {
    return (
      <div className="tt-page">
        <header className="tt-header">
          <div className="tt-logo">ADU<span>Check</span></div>
        </header>

        <main className="tt-landing">
          <div className="tt-landing-content">
            <h1>Find out if you can build an ADU</h1>
            <p className="tt-tagline">Answer a few questions and get your personalized ADU eligibility report in minutes.</p>

            <form onSubmit={handleStart} className="tt-address-form">
              <label>Enter your San Jose property address</label>
              <div className="tt-input-wrapper">
                <input
                  ref={inputRef}
                  type="text"
                  placeholder="e.g., 123 Main St, San Jose, CA"
                  value={address}
                  onChange={(e) => { setAddress(e.target.value); setSelectedIndex(-1) }}
                  onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                  onKeyDown={handleKeyDown}
                  autoComplete="off"
                />
                {loadingSuggestions && (
                  <div className="tt-input-spinner">
                    <span></span><span></span><span></span>
                  </div>
                )}
                {showSuggestions && suggestions.length > 0 && (
                  <div ref={suggestionsRef} className="tt-suggestions">
                    {suggestions.map((s, i) => (
                      <div
                        key={s.place_id}
                        className={`tt-suggestion ${i === selectedIndex ? 'selected' : ''}`}
                        onClick={() => handleSelectSuggestion(s)}
                        onMouseEnter={() => setSelectedIndex(i)}
                      >
                        {s.display_name}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {error && <p className="tt-error">{error}</p>}
              <button type="submit" className="tt-cta" disabled={!address.trim()}>
                Start My ADU Check
              </button>
            </form>

            <div className="tt-trust">
              <div className="tt-trust-item">
                <span className="tt-check-icon">✓</span>
                Free to use
              </div>
              <div className="tt-trust-item">
                <span className="tt-check-icon">✓</span>
                Based on official San Jose requirements
              </div>
              <div className="tt-trust-item">
                <span className="tt-check-icon">✓</span>
                Takes about 5 minutes
              </div>
            </div>
          </div>

          <div className="tt-landing-visual">
            <div className="tt-preview-card">
              <div className="tt-preview-header">Your ADU Report</div>
              <div className="tt-preview-item pass"><span>✓</span> Property qualifies</div>
              <div className="tt-preview-item pass"><span>✓</span> No flood zone issues</div>
              <div className="tt-preview-item pass"><span>✓</span> Same-day permit eligible</div>
              <div className="tt-preview-size">Max Size: <strong>1,200 sq ft</strong></div>
            </div>
          </div>
        </main>
      </div>
    )
  }

// Loading
  if (step === 'loading') {
    return (
      <div className="tt-page">
        <div className="tt-loading">
          <div className="tt-loading-icon">🏠</div>
          <h2>Retrieving property information</h2>
          <p className="tt-loading-address">{address}</p>

          <div className="tt-loading-steps">
            {LOADING_STEPS.map((s, i) => (
              <div
                key={i}
                className={`tt-loading-step ${loadingStep > i ? 'complete' : ''} ${loadingStep === i ? 'active' : ''}`}
              >
                <span className="tt-step-icon">
                  {loadingStep > i ? '✓' : s.icon}
                </span>
                <span className="tt-step-label">{s.label}</span>
                {loadingStep === i && <span className="tt-step-dots">...</span>}
              </div>
            ))}
          </div>

          <div className="tt-loading-bar">
            <div
              className="tt-loading-bar-fill"
              style={{ width: `${Math.min((loadingStep / 5) * 100, 100)}%` }}
            />
          </div>
        </div>
      </div>
    )
  }

  // Celebration overlay
  if (showCelebration) {
    return (
      <div className="tt-page">
        <div className="tt-celebration">
          <div className="tt-celebration-icon">🎉</div>
          <h2>{celebrationMessage}</h2>
        </div>
      </div>
    )
  }

  // Question Flow
  if (step === 'questions') {
    return (
      <div className="tt-page">
        <header className="tt-question-header">
          <button className="tt-back-link" onClick={handleBack}>
            ← Back
          </button>
          <div className="tt-progress-container">
            <div className="tt-progress-bar">
              <div className="tt-progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <span className="tt-progress-text">{getSectionName()}</span>
          </div>
        </header>

        <main className="tt-question-layout">
          <div className="tt-question-main">
            <div className="tt-question-content">
              <h1>{currentQ.title}</h1>
              <p className="tt-question-subtitle">{currentQ.subtitle}</p>

              <div className="tt-answer-area">
                {/* Auto-check display */}
                {currentQ.inputType === 'auto' && currentQ.checkKey && (
                  <div className={`tt-auto-result ${getCheckStatus(currentQ.checkKey) === true ? 'pass' : getCheckStatus(currentQ.checkKey) === false ? 'fail' : 'checking'}`}>
                    {getCheckStatus(currentQ.checkKey) === true && (
                      <>
                        <div className="tt-result-icon">✓</div>
                        <div className="tt-result-text">
                          <strong>Looks good!</strong>
                          <span>No issues found.</span>
                        </div>
                      </>
                    )}
                    {getCheckStatus(currentQ.checkKey) === false && (
                      <>
                        <div className="tt-result-icon fail">!</div>
                        <div className="tt-result-text">
                          <strong>Heads up</strong>
                          <span>This may require additional steps. We&apos;ll explain at the end.</span>
                        </div>
                      </>
                    )}
                    {getCheckStatus(currentQ.checkKey) === null && (
                      <>
                        <div className="tt-result-icon checking">?</div>
                        <div className="tt-result-text">
                          <strong>Checking...</strong>
                          <span>Verifying against city records.</span>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Yes/No buttons */}
                {currentQ.inputType === 'yesno' && (
                  <div className="tt-yesno-buttons">
                    <button
                      className={`tt-yesno ${answers[currentQ.id] === true ? 'selected' : ''}`}
                      onClick={() => handleAnswer(true)}
                    >
                      Yes
                    </button>
                    <button
                      className={`tt-yesno ${answers[currentQ.id] === false ? 'selected' : ''}`}
                      onClick={() => handleAnswer(false)}
                    >
                      No
                    </button>
                  </div>
                )}

                {/* Number input */}
                {currentQ.inputType === 'number' && (
                  <div className="tt-number-input">
                    <input
                      type="number"
                      value={answers[currentQ.id] as number || ''}
                      onChange={(e) => handleAnswer(Number(e.target.value))}
                      placeholder="Enter amount"
                    />
                    <span className="tt-number-unit">sq ft</span>
                  </div>
                )}

                {/* Radio cards */}
                {currentQ.inputType === 'radio-cards' && currentQ.options && (
                  <div className="tt-radio-cards">
                    {currentQ.options.map(opt => (
                      <button
                        key={opt.value}
                        className={`tt-radio-card ${answers[currentQ.id] === opt.value ? 'selected' : ''}`}
                        onClick={() => handleAnswer(opt.value)}
                      >
                        <div className="tt-radio-card-label">{opt.label}</div>
                        {opt.description && <div className="tt-radio-card-desc">{opt.description}</div>}
                      </button>
                    ))}
                  </div>
                )}

                {/* Show calculated max size after proposed_size question */}
                {currentQ.id === 'proposed_size' && (
                  <div className="tt-size-result">
                    <div className="tt-size-max">
                      Your maximum allowed: <strong>{aduCalc.maxSize > 0 ? `${aduCalc.maxSize.toLocaleString()} sq ft` : 'No limit (conversion)'}</strong>
                    </div>
                    {aduCalc.notes.map((n, i) => <p key={i} className="tt-size-note">{n}</p>)}
                    {(answers.proposed_size as number) > aduCalc.maxSize && aduCalc.maxSize > 0 && (
                      <p className="tt-size-warning">⚠️ Your proposed size exceeds the maximum</p>
                    )}
                    {(answers.proposed_size as number) >= 750 && (
                      <p className="tt-size-fee">💰 ADUs ≥750 sq ft require impact fees</p>
                    )}
                  </div>
                )}
              </div>

              <div className="tt-navigation">
                <button className="tt-continue" onClick={handleNext} disabled={!canContinue()}>
                  Continue
                </button>
              </div>
            </div>
          </div>

          <aside className="tt-help-panel">
            <h3>{currentQ.helpTitle}</h3>
            <ul>
              {currentQ.helpContent.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </aside>
        </main>
      </div>
    )
  }

  // Results Page
  return (
    <div className="tt-page">
      <header className="tt-results-header">
        <div className="tt-logo">ADU<span>Check</span></div>
        <button className="tt-start-over" onClick={() => { setStep('landing'); setCurrentQuestion(0) }}>
          Check Another Property
        </button>
      </header>

      <main className="tt-results">
        <div className="tt-results-hero">
          <div className="tt-results-icon">🏠</div>
          <h1>Your ADU Eligibility Report</h1>
          <p className="tt-results-address">{address}</p>
        </div>

        {/* Pre-approved fast track */}
        <section className={`tt-fasttrack ${preApproved.eligible ? 'eligible' : ''}`}>
          <div className="tt-fasttrack-badge">
            {preApproved.eligible ? '🚀 Same-Day Permit Eligible' : '📋 Standard Review Required'}
          </div>
          <h2>{preApproved.eligible ? 'Great news! You qualify for the fast track.' : 'Your property requires standard review.'}</h2>
          {preApproved.eligible ? (
            <p>Your property qualifies for San Jose&apos;s Pre-Approved ADU Program. Choose a pre-approved vendor and get your permit in as little as <strong>one day</strong>.</p>
          ) : (
            <>
              <p>A few factors require additional review:</p>
              <ul>
                {preApproved.reasons.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
            </>
          )}
          {preApproved.eligible && (
            <button className="tt-view-vendors" onClick={() => setShowVendorCatalog(!showVendorCatalog)}>
              {showVendorCatalog ? 'Hide Vendors' : 'View Pre-Approved Vendors'}
            </button>
          )}
        </section>

        {/* Vendor catalog */}
        {showVendorCatalog && (
          <section className="tt-vendors">
            <h3>Pre-Approved ADU Vendors</h3>
            <p>These companies have plans pre-approved by San Jose for expedited permitting.</p>
            <div className="tt-vendor-grid">
              {PREAPPROVED_VENDORS.map((v, i) => (
                <div key={i} className="tt-vendor-card">
                  <div className="tt-vendor-name">{v.name}</div>
                  <div className="tt-vendor-sizes">{v.sizes}</div>
                  <div className="tt-vendor-plans">
                    {v.plans.map((p, j) => <span key={j}>{p}</span>)}
                  </div>
                  {v.website && (
                    <a href={v.website} target="_blank" rel="noopener noreferrer" className="tt-vendor-link">
                      Get a Quote →
                    </a>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Size Summary */}
        <section className="tt-size-summary">
          <h3>Your ADU Configuration</h3>
          <div className="tt-size-grid">
            <div className="tt-size-card main">
              <div className="tt-size-label">Maximum ADU Size</div>
              <div className="tt-size-value">{aduCalc.maxSize > 0 ? `${aduCalc.maxSize.toLocaleString()} sq ft` : 'Based on space'}</div>
            </div>
            <div className="tt-size-card">
              <div className="tt-size-label">Your Proposed Size</div>
              <div className="tt-size-value">{(answers.proposed_size as number).toLocaleString()} sq ft</div>
            </div>
            <div className="tt-size-card">
              <div className="tt-size-label">ADU Type</div>
              <div className="tt-size-value">{(answers.adu_type as string).replace('-', ' ')}</div>
            </div>
            <div className="tt-size-card">
              <div className="tt-size-label">Standards</div>
              <div className="tt-size-value">{answers.standards === 'city' ? 'City' : 'State'}</div>
            </div>
          </div>
        </section>

        {/* Checklist summary */}
        <section className="tt-checklist-summary">
          <h3>Property Checks</h3>
          <div className="tt-check-grid">
            {['in_san_jose', 'permits', 'code_enforcement', 'flood_zone', 'geohazard', 'wui_zone', 'historic'].map(key => {
              const status = getCheckStatus(key)
              const labels: Record<string, string> = {
                in_san_jose: 'In San Jose',
                permits: 'Permits on file',
                code_enforcement: 'No code violations',
                flood_zone: 'Flood zone clear',
                geohazard: 'No geological hazards',
                wui_zone: 'Not in fire zone',
                historic: 'Not historic property',
              }
              return (
                <div key={key} className={`tt-check-item ${status === true ? 'pass' : status === false ? 'fail' : 'unknown'}`}>
                  <span className="tt-check-icon">{status === true ? '✓' : status === false ? '!' : '?'}</span>
                  {labels[key]}
                </div>
              )
            })}
          </div>
        </section>

        {/* Next steps */}
        <section className="tt-next-steps">
          <h3>Next Steps</h3>
          <ol>
            <li>
              <strong>Contact an ADU professional</strong>
              <p>Get quotes from pre-approved vendors or local architects.</p>
            </li>
            <li>
              <strong>Request water flow info</strong>
              <p>Contact your water company for hydrant flow data (1,000 gpm at 20 psi).</p>
            </li>
            <li>
              <strong>Prepare your submittal</strong>
              <p>Review San Jose Bulletin #211 for complete plan requirements.</p>
            </li>
            <li>
              <strong>Submit your application</strong>
              <p>Visit sjpermits.org to begin the permit process.</p>
            </li>
          </ol>
        </section>

        {/* CTA */}
        <section className="tt-cta-section">
          <h3>Ready to start your ADU project?</h3>
          <p>Get quotes from pre-approved vendors who can help you build faster.</p>
          <button className="tt-cta-button" onClick={() => setShowVendorCatalog(true)}>
            View Pre-Approved Vendors
          </button>
        </section>

        <footer className="tt-footer">
          <p>Based on San Jose Bulletin #210 - ADU Universal Checklist</p>
          <p className="tt-disclaimer">This tool provides preliminary information only. Always verify with the City of San Jose.</p>
        </footer>
      </main>
    </div>
  )
}
