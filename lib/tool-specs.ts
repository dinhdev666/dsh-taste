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
  /** Script directory: the primary skill by default, or the package root for generated extras. */
  readonly scope?: 'skill' | 'package'
  readonly positional?: readonly string[]
  /** Parameter keys whose flags must appear before the positional arguments. */
  readonly leadingFlags?: readonly string[]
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
      kind: { type: 'string', flag: '--kind', value: 'string', description: 'Alias of --page for the page kind.' },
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
      brand: { type: 'string', flag: '--brand', value: 'string', description: 'Hex or brand colour input for css instead of --palette.' },
      why: { type: 'string', flag: '--why', value: 'string', description: 'Reason recorded with swap-palette.' },
      mono: { type: 'boolean', flag: '--mono' },
      noMono: { type: 'boolean', flag: '--no-mono' },
      dark: { type: 'boolean', flag: '--dark' },
      light: { type: 'boolean', flag: '--light' },
      axis: { type: 'boolean', flag: '--axis' },
      character: { type: 'boolean', flag: '--character' },
      serif: { type: 'boolean', flag: '--serif' },
      typesOnly: { type: 'boolean', flag: '--types-only' },
      noRecent: { type: 'boolean', flag: '--no-recent' },
      noRecord: { type: 'boolean', flag: '--no-record', description: 'Do not write this draw to recent or history state.' },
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
      opening: { type: 'string', flag: '--opening', value: 'string', description: 'Opening move id, or none to leave the hero still.' },
      actionColour: { type: 'string', flag: '--action-colour', value: 'string', description: 'Action colour: ink or a palette role.' },
      primary: { type: 'string', flag: '--primary', value: 'string', description: 'Main action wording; a store, download or install action is read as link.' },
      name: { type: 'string', flag: '--name', value: 'string', description: 'Client or project name for the plan.' },
      seed: { type: 'string', flag: '--seed', value: 'string', description: 'Replay seed; any string is accepted.' },
      subjects: { type: 'number', flag: '--subjects', value: 'number', description: 'Number of picture subjects; default 1.' },
      picture: { type: 'string', flag: '--picture', value: 'string', description: 'Picture idea id or family to force.' },
      view: { type: 'string', flag: '--view', value: 'string', description: 'Product view, for example wide.' },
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
      page: { type: 'string', flag: '--page', value: 'string', description: 'Alias of --kind for the page kind.' },
      category: { type: 'string', flag: '--category', value: 'string', description: 'What is sold, for the headline-by-category check.' },
      year: { type: 'string', flag: '--year', value: 'string' },
      json: JSON_FIELD,
      args: ARGS_FIELD,
    },
  },
  taste_motion_lint: {
    script: 'scripts/motion-lint.mjs',
    timeoutMs: 180000,
    description: 'Static motion check before rendering: reads CSS, JavaScript and inline page motion for transition-all, ease-in entrances, animated layout properties and missing reduced-motion rules, with file:line.',
    positional: ['targets'],
    fields: {
      targets: { type: 'array', items: { type: 'string' }, required: true, description: 'Pages, folders, .css or .js files to scan.' },
      kind: { type: 'string', flag: '--kind', value: 'string', description: 'Page kind: tech, software, gaming, product, place or service.' },
      kit: { type: 'boolean', flag: '--kit', description: 'Also read the kit files under assets/.' },
      json: JSON_FIELD,
      args: ARGS_FIELD,
    },
  },
  taste_consistency: {
    script: 'scripts/consistency.mjs',
    timeoutMs: 1260000,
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
      narrow: { type: 'number', flag: '--narrow', value: 'number', description: 'Width of the extra narrow pass; default 320 when any width is under 700, 0 disables it.' },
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
      noNarrow: { type: 'boolean', flag: '--no-narrow', description: 'Skip the extra narrow-width pass.' },
      noArea: { type: 'boolean', flag: '--no-area', description: 'Skip the empty-area check.' },
      noBasics: { type: 'boolean', flag: '--no-basics', description: 'Skip the accessibility, keyboard, head and form basics.' },
      noStory: { type: 'boolean', flag: '--no-story', description: 'Skip story checks.' },
      noChoices: { type: 'boolean', flag: '--no-choices', description: 'Skip choice checks.' },
      noRules: { type: 'boolean', flag: '--no-rules', description: 'Skip the owner rule checks.' },
      noMotion: { type: 'boolean', flag: '--no-motion', description: 'Skip the motion checks.' },
      noFinish: { type: 'boolean', flag: '--no-finish', description: 'Skip the finish checks.' },
      noPictures2: { type: 'boolean', flag: '--no-pictures2', description: 'Skip the second picture pass.' },
      noPhone2: { type: 'boolean', flag: '--no-phone2', description: 'Skip the second phone pass.' },
      noStudy: { type: 'boolean', flag: '--no-study', description: 'Skip the studied-page measures.' },
      noScreens: { type: 'boolean', flag: '--no-screens', description: 'Skip the screen checks.' },
      noSlips: { type: 'boolean', flag: '--no-slips', description: 'Skip the slip checks.' },
      noVisuals: { type: 'boolean', flag: '--no-visuals' },
      noAddress: { type: 'boolean', flag: '--no-address' },
      noRhythm: { type: 'boolean', flag: '--no-rhythm' },
      noRhythmExpand: { type: 'boolean', flag: '--no-rhythm-expand' },
      noMotionHooks: { type: 'boolean', flag: '--no-motion-hooks' },
      args: ARGS_FIELD,
    },
  },
  taste_inspect: {
    script: 'scripts/inspect.mjs',
    timeoutMs: 450000,
    description: 'The close look: renders a trusted local page at 1440 and 390 at 2x, cuts out every visual into labelled contact sheets and crops, measures hints and lists the craft checklist questions. With round, records a polish round in .taste-skill/polish.md.',
    positional: ['target'],
    fields: {
      target: { type: 'string', required: true, description: 'Page, folder or local URL to inspect.' },
      out: { type: 'string', flag: '--out', value: 'string', description: 'Output directory; default .taste-skill/inspect in the project folder.' },
      round: { type: 'boolean', flag: '--round', description: 'Append a polish round; an unchanged page is refused and exits 1.' },
      strip: { type: 'boolean', flag: '--strip', description: 'Also capture the whole page scrolled by real wheel ticks.' },
      root: { type: 'string', flag: '--root', value: 'string', description: 'Folder to serve instead of the page folder.' },
      profile: { type: 'string', flag: '--profile', value: 'string', description: 'Chrome profile directory to use.' },
      port: { type: 'number', flag: '--port', value: 'number', description: 'Local port to serve the page on.' },
      args: ARGS_FIELD,
    },
  },
  taste_rates: {
    script: 'scripts/rates.mjs',
    timeoutMs: 180000,
    description: 'Compare counts and rates across two periods with disjoint groups, reconcile totals and generate a local rates.html, rates.css and rates.js. Use for dashboards and reports; pass example to generate the bundled sample.',
    positional: ['input'],
    fields: {
      input: { type: 'string', description: 'Local UTF-8 counts JSON, at most 16 KiB. Required unless example is true; do not combine with example.' },
      example: { type: 'boolean', flag: '--example', description: 'Use the bundled sample instead of a file.' },
      json: JSON_FIELD,
      args: ARGS_FIELD,
    },
  },
  taste_lineup: {
    script: 'tools/lineup.mjs',
    scope: 'package',
    timeoutMs: 300000,
    description: 'Compare 2 to 26 completed look report.json files from one or several projects. Writes .taste-skill/lineup.html with measured layout comparisons and recurring patterns; screens also embeds reduced opening screenshots using a local browser.',
    positional: ['reports'],
    leadingFlags: ['screens'],
    fields: {
      reports: { type: 'array', items: { type: 'string' }, required: true, description: 'Local taste-look/1 reports under 2 MB each, in the order to letter them A to Z. All must share viewport sizes.' },
      screens: { type: 'boolean', flag: '--screens', description: 'Read matching JPEGs beside each report and embed reduced copies; keep the result private.' },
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
      page: { type: 'string', flag: '--page', value: 'string', description: 'Alias of --kind for the page kind.' },
      category: { type: 'string', flag: '--category', value: 'string' },
      primary: { type: 'string', flag: '--primary', value: 'string' },
      rounds: { type: 'number', flag: '--rounds', value: 'number', description: 'Gate rounds for a new build, default 3.' },
      new: { type: 'boolean', flag: '--new', description: 'Start a new build even when one is open.' },
      done: { type: 'string', flag: '--done', value: 'string', description: 'The user\'s own words for the finished page, at least 12 characters.' },
      quick: { type: 'boolean', flag: '--quick' },
      profile: { type: 'string', flag: '--profile', value: 'string' },
      fingerprint: { type: 'boolean', flag: '--fingerprint', description: 'Print the page fingerprint as JSON for inspect round; runs no checks and writes nothing.' },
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
      target: { type: 'string', description: 'Built HTML file or local loopback URL. Required unless assets is set.' },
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
      assets: { type: 'string', flag: '--assets', value: 'string', description: 'Folder of local images, fonts or footage to preview without a target; optional name and cover only.' },
      json: JSON_FIELD,
      args: ARGS_FIELD,
    },
  },
  taste_perf: {
    script: 'scripts/perf.mjs',
    timeoutMs: 900000,
    description: 'Run the built-page performance check in headless Chrome: bytes, requests, fonts, images, WebGL contexts, long tasks, FCP, LCP, layout shift and scroll smoothness against references/perf.md. Reports PASS, WARN or FAIL; a reported FAIL is a conclusion, not a tool crash.',
    positional: ['target'],
    fields: {
      target: { type: 'string', required: true, description: 'Page, folder or local URL to measure.' },
      profile: { type: 'string', flag: '--profile', value: 'string', description: 'Chrome profile directory, in the OS temp folder or the project .taste-skill; upstream chooses one by default.' },
      json: { type: 'string', flag: '--json', value: 'string', description: 'Write the full result as JSON to this file and print nothing else.' },
      w: { type: 'array', items: { type: 'string' }, flag: '--w', value: 'string', repeat: true, description: 'Viewport width to measure; repeat for more widths (default 1440 and 390).' },
      runs: { type: 'number', flag: '--runs', value: 'number', description: 'Loads per timing median, default 3.' },
      port: { type: 'number', flag: '--port', value: 'number', description: 'First local port to try; the script also uses the nine after it.' },
      root: { type: 'string', flag: '--root', value: 'string', description: 'Serve this folder instead of the page folder.' },
      args: ARGS_FIELD,
    },
  },
}
