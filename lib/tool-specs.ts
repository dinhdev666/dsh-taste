/**
 * Declarative parameter and flag specifications for the agent-facing tools.
 *
 * `fields` doubles as the public parameter schema and as the argv flag map. Keep
 * this data separate from the tool wiring so schema changes are easy to review.
 */
type FieldSpec = {
  readonly type: 'string' | 'number' | 'boolean' | 'array'
  readonly items?: { readonly type: 'string' }
  readonly enum?: readonly string[]
  readonly required?: true
  readonly description?: string
  readonly flag?: string
  readonly value?: 'string' | 'number'
  readonly repeat?: true
}

export interface ToolSpec {
  readonly script: string
  readonly timeoutMs: number
  readonly description: string
  readonly positional?: readonly string[]
  readonly fields: Record<string, FieldSpec>
}

export interface FlagSpec {
  readonly flag: string
  readonly value?: 'string' | 'number'
  readonly repeat?: true
}

const ARGS_FIELD: FieldSpec = { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' }
const JSON_FIELD: FieldSpec = { type: 'boolean', flag: '--json' }

/**
 * Declarative specs: `fields` doubles as the parameter schema and as the flag
 * map. A field with a `flag` becomes a flag; a field named in `positional`
 * becomes a leading positional argument.
 */
export const SPECS: Readonly<Record<string, ToolSpec>> = {
  taste_start: {
    script: 'scripts/start.mjs',
    timeoutMs: 120000,
    description: 'Deal a palette and type pairing, print a brand :root, list type pairings, swap a dealt palette, or deal the page plan (mode plan) for upstream taste-skill 2.6.',
    positional: ['mode'],
    fields: {
      mode: {
        type: 'string',
        enum: ['deal', 'plan', 'swap-palette', 'css', 'brand', 'types'],
        required: true,
        description: 'start.mjs subcommand: deal, plan, swap-palette, css, brand or types.',
      },
      page: { type: 'string', flag: '--page', value: 'string', description: 'Page kind: tech, software, gaming, product, service or place.' },
      trade: { type: 'string', flag: '--trade', value: 'string', description: 'What the business sells or makes; a trade name or a brief word.' },
      brief: { type: 'string', flag: '--brief', value: 'string', description: 'Client facts for plan; public English or German facts only.' },
      palette: { type: 'string', flag: '--palette', value: 'string', description: 'Palette id from library/palettes.json.' },
      type: { type: 'string', flag: '--type', value: 'string', description: 'Type pairing id for css, or page type for plan.' },
      bg: { type: 'string', flag: '--bg', value: 'string' },
      ink: { type: 'string', flag: '--ink', value: 'string' },
      accent: { type: 'string', flag: '--accent', value: 'string' },
      surface: { type: 'string', flag: '--surface', value: 'string' },
      muted: { type: 'string', flag: '--muted', value: 'string' },
      radius: { type: 'string', flag: '--radius', value: 'string', description: 'sharp, soft or round.' },
      why: { type: 'string', flag: '--why', value: 'string', description: 'Reason recorded with swap-palette.' },
      mono: { type: 'boolean', flag: '--mono' },
      dark: { type: 'boolean', flag: '--dark' },
      light: { type: 'boolean', flag: '--light' },
      axis: { type: 'boolean', flag: '--axis' },
      character: { type: 'boolean', flag: '--character' },
      serif: { type: 'boolean', flag: '--serif' },
      typesOnly: { type: 'boolean', flag: '--types-only' },
      noRecent: { type: 'boolean', flag: '--no-recent' },
      force: { type: 'boolean', flag: '--force' },
      history: { type: 'string', flag: '--history', value: 'string' },
      recent: { type: 'string', flag: '--recent', value: 'string' },
      sections: { type: 'number', flag: '--sections', value: 'number', description: 'Plan section count, including the hero and close.' },
      sectionPlan: { type: 'string', flag: '--section-plan', value: 'string', description: 'File naming each section of a plan.' },
      motion: { type: 'string', flag: '--motion', value: 'string', description: 'For plan: ask or a dealt motion choice.' },
      effect: { type: 'string', flag: '--effect', value: 'string', description: 'For plan: ask or a dealt effect choice.' },
      street: { type: 'string', flag: '--street', value: 'string' },
      long: { type: 'boolean', flag: '--long' },
      has: { type: 'string', flag: '--has', value: 'string', description: 'Comma list of supplied material: photo, ui, film, object, setting, logo, art.' },
      carry: { type: 'string', flag: '--carry', value: 'string', description: 'Comma list of what the copy notes hold: words, list, photos, steps, figures.' },
      action: { type: 'string', flag: '--action', value: 'string', description: 'booking, order, trial, visit, contact or link.' },
      booking: { type: 'string', flag: '--booking', value: 'string', description: 'stay, table or class.' },
      lastSection: { type: 'string', flag: '--last-section', value: 'string', description: 'For example form.' },
      tone: { type: 'string', flag: '--tone', value: 'string', description: 'warm, editorial, product, tech or playful.' },
      temper: { type: 'string', flag: '--temper', value: 'string', description: 'quiet, lively or loud.' },
      story: { type: 'string', flag: '--story', value: 'string' },
      hero: { type: 'string', flag: '--hero', value: 'string' },
      architecture: { type: 'string', flag: '--architecture', value: 'string' },
      redeal: { type: 'boolean', flag: '--redeal' },
      verbose: { type: 'boolean', flag: '--verbose' },
      args: ARGS_FIELD,
    },
  },
  taste_style: {
    script: 'scripts/style.mjs',
    timeoutMs: 300000,
    description: 'Deal distinct opening directions for a site, product, portfolio, place, software or dashboard brief with style.mjs. Returns about five fits; add --from, --start and --type to render editable HTML/CSS.',
    positional: ['kind', 'brief'],
    fields: {
      kind: {
        type: 'string',
        enum: ['site', 'product', 'portfolio', 'place', 'software', 'dashboard'],
        required: true,
        description: 'What to design: site, product, portfolio, place, software (marketing) or dashboard (tool).',
      },
      brief: { type: 'string', required: true, description: 'Public English or German facts: trade, distinctive facts and desired action. No private text or shell syntax.' },
      media: { type: 'string', enum: ['photo', 'work', 'film', 'ui', 'model', 'data', 'type'], flag: '--media', value: 'string', description: 'Supplied material kind.' },
      single: { type: 'boolean', flag: '--single', description: 'The brief has one subject.' },
      pool: { type: 'number', flag: '--pool', value: 'number', description: 'Show 2-100 eligible choices in brief order.' },
      invent: { type: 'boolean', flag: '--invent', description: 'Allow invention only for an open product, neutral software demo or requested graphic study.' },
      all: { type: 'boolean', flag: '--all', description: 'List all eligible styles.' },
      count: { type: 'number', flag: '--count', value: 'number', description: 'Number of alternatives, 1-8.' },
      at: { type: 'string', flag: '--at', value: 'string', description: 'Pin a full scene position, for example low-left.' },
      json: JSON_FIELD,
      from: { type: 'string', flag: '--from', value: 'string', description: 'Comma-separated style ids to repeat.' },
      start: { type: 'boolean', flag: '--start', description: 'Write opening.html and opening.css under .taste-skill/start/<id>/.' },
      story: { type: 'boolean', flag: '--story', description: 'Also deal a page story under .taste-skill/story/<id>/.' },
      gsap: { type: 'boolean', flag: '--gsap', description: 'Use existing GSAP globals in the story.' },
      type: { type: 'boolean', flag: '--type', description: 'With --start, include the chosen local Latin font and its license.' },
      display: { type: 'string', enum: ['same', 'wide', 'condensed', 'stacked', 'poster', 'rounded', 'contrast', 'geometric', 'serif'], flag: '--display', value: 'string', description: 'Display treatment for public pages.' },
      title: { type: 'string', flag: '--title', value: 'string', description: 'Heading to fit at 15 widths with --start, --type and Chrome/Edge.' },
      words: { type: 'string', flag: '--words', value: 'string', description: 'JSON labels file replacing --title.' },
      image: { type: 'array', items: { type: 'string' }, flag: '--image', value: 'string', repeat: true, description: 'Local still for photo or work; repeat up to 24 times.' },
      sheet: { type: 'boolean', flag: '--sheet', description: 'Compare fitted openings on one contact sheet.' },
      embed: { type: 'boolean', flag: '--embed', description: 'Embed up to four photos in a private proof.' },
      light: { type: 'string', flag: '--light', value: 'string', description: 'Comma-separated RRGGBB gradient or colored sheets for abstract openings without media.' },
      seed: { type: 'number', flag: '--seed', value: 'number', description: 'Seed 0-4294967295 to replay a draw.' },
      fresh: { type: 'boolean', flag: '--fresh', description: 'Skip recent style history.' },
      args: ARGS_FIELD,
    },
  },
  taste_copy_lint: {
    script: 'scripts/copy-lint.mjs',
    timeoutMs: 180000,
    description: 'Static copy linter: slop words, residue, device budgets, [NEED] placeholders and markdown leaks, with file:line.',
    positional: ['targets'],
    fields: {
      targets: { type: 'array', items: { type: 'string' }, required: true, description: 'Pages, folders, .md or .txt files to scan.' },
      kind: { type: 'string', flag: '--kind', value: 'string', description: 'Page kind: tech, software, gaming, product, place or service.' },
      category: { type: 'string', flag: '--category', value: 'string', description: 'What is sold, for the headline-by-category check.' },
      year: { type: 'string', flag: '--year', value: 'string' },
      json: JSON_FIELD,
      args: ARGS_FIELD,
    },
  },
  taste_consistency: {
    script: 'scripts/consistency.mjs',
    timeoutMs: 600000,
    description: 'The real-browser gate: walks every screen at each width in headless Chrome and reports FAIL/WARN layout, text, nav, button, motion, visual, copy and wiring findings.',
    positional: ['target'],
    fields: {
      target: { type: 'string', required: true, description: 'Page path or local URL to open.' },
      widths: { type: 'string', flag: '--widths', value: 'string', description: 'Comma-separated widths; default 1440,1024,820,768,390.' },
      rhythmWidths: { type: 'string', flag: '--rhythm-widths', value: 'string' },
      profile: { type: 'string', flag: '--profile', value: 'string', description: 'Chrome profile directory in the OS temp folder or project .taste-skill; upstream chooses one by default.' },
      page: { type: 'string', flag: '--page', value: 'string', description: 'Page kind: tech, gaming, software, product, place or service.' },
      type: { type: 'string', flag: '--type', value: 'string', description: 'Alias of --page for the page kind.' },
      category: { type: 'string', flag: '--category', value: 'string' },
      audience: { type: 'string', flag: '--audience', value: 'string' },
      place: { type: 'string', flag: '--place', value: 'string' },
      products: { type: 'string', flag: '--products', value: 'string' },
      primary: { type: 'string', flag: '--primary', value: 'string', description: 'The main action wording.' },
      knownBrand: { type: 'boolean', flag: '--known-brand' },
      techSubject: { type: 'boolean', flag: '--tech-subject', description: 'Treat a product page as technical.' },
      addressAllow: { type: 'string', flag: '--address-allow', value: 'string', description: 'Pipe-separated permitted address, phone or contact text.' },
      deadline: { type: 'number', flag: '--deadline', value: 'number', description: 'Whole check deadline in seconds.' },
      quick: { type: 'boolean', flag: '--quick' },
      stops: { type: 'boolean', flag: '--stops' },
      out: { type: 'string', flag: '--out', value: 'string' },
      root: { type: 'string', flag: '--root', value: 'string' },
      port: { type: 'number', flag: '--port', value: 'number' },
      json: JSON_FIELD,
      noSweep: { type: 'boolean', flag: '--no-sweep' },
      noSlow: { type: 'boolean', flag: '--no-slow' },
      noReduced: { type: 'boolean', flag: '--no-reduced' },
      noHidden: { type: 'boolean', flag: '--no-hidden' },
      noGl: { type: 'boolean', flag: '--no-gl-fallback' },
      noVisuals: { type: 'boolean', flag: '--no-visuals' },
      noAddress: { type: 'boolean', flag: '--no-address' },
      noRhythm: { type: 'boolean', flag: '--no-rhythm' },
      noRhythmExpand: { type: 'boolean', flag: '--no-rhythm-expand' },
      noMotionHooks: { type: 'boolean', flag: '--no-motion-hooks' },
      noTiles: { type: 'boolean', flag: '--no-tiles' },
      args: ARGS_FIELD,
    },
  },
  taste_gate: {
    script: 'scripts/gate.mjs',
    timeoutMs: 600000,
    description: 'The finish gate: with start it arms a build; with a target it runs the consistency, layout and copy checks and prints GATE: PASS, OPEN, SETUP, ERROR, OFF or DONE. Use done only when the user says the page is finished.',
    positional: ['target'],
    fields: {
      target: { type: 'string', description: 'Page, URL or build root to check; omit when only done is sent.' },
      start: { type: 'string', flag: '--start', value: 'string', description: 'Arm or retarget the build at this page or local URL, then finish with a plain gate run.' },
      root: { type: 'string', flag: '--root', value: 'string' },
      kind: { type: 'string', flag: '--kind', value: 'string' },
      category: { type: 'string', flag: '--category', value: 'string' },
      primary: { type: 'string', flag: '--primary', value: 'string' },
      rounds: { type: 'number', flag: '--rounds', value: 'number', description: 'Gate rounds for a new build, default 3.' },
      new: { type: 'boolean', flag: '--new', description: 'Start a new build even when one is open.' },
      done: { type: 'string', flag: '--done', value: 'string', description: 'The user\'s own words for the finished page, at least 12 characters.' },
      quick: { type: 'boolean', flag: '--quick' },
      profile: { type: 'string', flag: '--profile', value: 'string' },
      json: JSON_FIELD,
      args: ARGS_FIELD,
    },
  },
  taste_shoot: {
    script: 'scripts/shoot.mjs',
    timeoutMs: 300000,
    description: 'Screenshot a page full-length and capture per-section tiles through headless Chrome.',
    fields: {
      url: { type: 'string', required: true, flag: '--url', value: 'string', description: 'Page path or local URL to shoot.' },
      out: { type: 'string', required: true, flag: '--out', value: 'string', description: 'Output PNG path.' },
      width: { type: 'number', flag: '--w', value: 'number', description: 'Viewport width, default 1440.' },
      height: { type: 'number', flag: '--h', value: 'number', description: 'Viewport height.' },
      profile: { type: 'string', flag: '--profile', value: 'string' },
      dark: { type: 'boolean', flag: '--dark' },
      reduced: { type: 'boolean', flag: '--reduced' },
      wait: { type: 'number', flag: '--wait', value: 'number' },
      port: { type: 'number', flag: '--port', value: 'number' },
      root: { type: 'string', flag: '--root', value: 'string' },
      tiles: { type: 'string', flag: '--tiles', value: 'string', description: 'Directory for section tile JPGs; default tiles/ beside --out.' },
      noTiles: { type: 'boolean', flag: '--no-tiles' },
      args: ARGS_FIELD,
    },
  },
  taste_look: {
    script: 'scripts/look.mjs',
    timeoutMs: 420000,
    description: 'Review a trusted local build in headless Chrome at desktop, tablet and phone widths with look.mjs. Writes screenshots and report.json under .taste-skill/look/ and reports layout breakage; exit 1 is a finding, not a tool crash.',
    positional: ['target'],
    fields: {
      target: { type: 'string', required: true, description: 'Built HTML file or local loopback URL.' },
      kind: { type: 'string', enum: ['product', 'software', 'portfolio', 'place', 'site', 'dashboard'], flag: '--kind', value: 'string', description: 'Page kind, default site.' },
      full: { type: 'boolean', flag: '--full', description: 'Add strip, section checks and page.jpg.' },
      quick: { type: 'boolean', flag: '--quick', description: 'Only 1440 and 390 views.' },
      edges: { type: 'boolean', flag: '--edges', description: 'Check CSS breakpoints.' },
      strip: { type: 'boolean', flag: '--strip', description: 'Take scroll stills.' },
      at: { type: 'string', flag: '--at', value: 'string', description: 'One size, a preset width or WIDTHxHEIGHT.' },
      name: { type: 'string', flag: '--name', value: 'string', description: 'Folder name under .taste-skill/look/.' },
      root: { type: 'string', flag: '--root', value: 'string', description: 'Folder to serve instead of the page folder.' },
      wait: { type: 'number', flag: '--wait', value: 'number', description: 'Extra wait per view in milliseconds, 0-5000.' },
      against: { type: 'string', flag: '--against', value: 'string', description: 'Earlier report.json to compare layouts.' },
      cover: { type: 'string', flag: '--cover', value: 'string', description: 'With assets: image number and left,top,right,bottom crop percentages.' },
      motion: { type: 'string', flag: '--motion', value: 'string', description: 'Scroll range start:end up to three screens, or task for one task flow.' },
      task: { type: 'array', items: { type: 'string' }, flag: '--task', value: 'string', repeat: true, description: 'JSON steps file for a keyboard, pointer or scroll task flow; repeat up to three times.' },
      assets: { type: 'string', flag: '--assets', value: 'string', description: 'Folder of local media to inspect; optional name and cover only.' },
      json: JSON_FIELD,
      args: ARGS_FIELD,
    },
  },
}
