# USJ-R SEA Alumni Project Design System
This document outlines the core styling conventions, color palettes, and structural layouts governing the USJ-R SEA Alumni Platform.

## Agent Workflow: Iterative Delivery
- **Prioritize Rapid Iteration**: Agents should prioritize quick, small, verifiable iterations and incremental design revisions over prolonged, single-turn efforts unless explicitly instructed otherwise by the operator. Verification is visual and runtime-based via the active dev server; do not run build or lint commands to verify UI edits.
- **Early Feedback Alignment**: Keep UI and stylistic changes targeted and check in frequently with working previews or focused updates to ensure visual alignment before committing to extensive overhauls.

### Communication: Concise Responses
Keep explanations, responses, and progress updates concise and focused. Avoid unnecessary elaboration, repetition, or verbosity unless explicitly requested by the operator.
- **Lead with the Answer**: Present the solution, result, or key finding first. Provide supporting context only when necessary.
- **Limit Unsolicited Explanations**: Do not explain routine implementation details, obvious decisions, or straightforward changes unless clarification is needed.
- **Expand on Demand**: Provide detailed explanations, rationale, alternatives, and implementation walkthroughs when explicitly requested or when necessary to prevent ambiguity or errors.

## Color Palette

### Primary System
- **Engineering Ochre (`#d97706`)**: The anchor of the platform. Used for primary call-to-action buttons, active navigation states, primary branding headers, and status badges (e.g., successful actions or important links).
- **Engineering Ochre Prominent Hover (`#b45309`)**: Applied universally to give deep affordance feedback.

- **USJ-R Green (`#1a5f3f`)**: Kept for secondary elements honoring legacy university branding.
- **USJ-R Green Prominent Hover (`#2d7a4f`)**: Applied when interacting with secondary components.
- **Gold Accent (`#d4af37`)**: Reserved strictly for high-priority secondary/tertiary engagement, noticeably the `"Donate"` button. Its high contrast against Green makes it stand out without overpowering the theme.
- **Gold Hover (`#c19b2a`)**: Feedback state for Gold accent items.


### Secondary & Neutrals
- **Background Tones**: Elements sit on very bright, low-noise backgrounds (`#f9fafb` or `bg-gray-50`) and pure White (`#ffffff` or `bg-white`) inside cards. This ensures typography pops immediately off the page and content takes center stage.
- **Typography Base**: High-contrast grays (`text-gray-900` `#1f2937`) for headers. Mid-tone grays (`text-gray-600` / `700`) for body text, guaranteeing accessibility reading standards.
- **Borders & Dividers**: Subdued dividing borders (`border-gray-100` / `border-gray-200`) prevent sections from bleeding into each other.

## Typography & Iconography
- **Font Face**: The system leans on generic system-sans interfaces (`font-sans`), taking advantage of clean native rendering.
- **Weights**: Heavy uses of `font-bold` for segment headers and `font-semibold` for buttons create strong demarcations in the document flow.
- **Icons**: Lucide React drives the iconography. Using a consistent 2px stroke creates a soft but precise line language, bridging paragraphs of text seamlessly (e.g., event properties: `<Calendar />`, `<MapPin />`, `<Users />`).

## UX & Layout Patterns
- **Responsive Architecture**: The frontend respects mobile contexts heavily. Native desktop layouts utilize wide containers (`max-w-6xl`) with sticky `TopBar` implementations. Mobile delegates dense navigation to the `MegaMenu`, which implicitly manages its open/close state upon interaction.
- **Card-Driven Feed**: Community content (Bulletins, Events) applies a consistent "floating card" motif (`bg-white rounded-lg shadow-md`). Interactions enhance this (`hover:shadow-xl hover:scale-105`), creating a dynamic, reactive application surface.
- **Dashboard Consistency**: Administratative sections isolate themselves into full-height workspace environments with a persistent locked navigation slider and a smoothly scrolling unified content column. Floating Action Buttons (FABs) provide rapid "scroll-to-top" access.
- **Active Feedback**: The UI never leaves the user guessing. Notifications for pending statuses use unmistakable warning colors (`bg-yellow-100 text-yellow-800`), matching standardized color feedback conventions.
- **Shared Feed, Degree Badges & Department Logos**: Community feed pages (`Bulletin` and `HallOfFame`) share `FeedSidebarFilters` (Title search, Article/Headline view toggle, date range, and `"Clear all filters"` persisted in `sessionStorage` via `feedFilterHelpers.ts`). Degree badges use `getDegreeBadgeClass` in `src/app/views/formatters.ts` (including `'SEA'` in Engineering Ochre `#d97706` / border `#b45309`). Department/SEA emblems render through `DepartmentLogo` (`src/app/components/user/DepartmentLogo.tsx`) with a 3-stage fallback: `/images/logos/<abbr-lowercase>.png` → `/images/logos/sea.png` → bundled `usjr-logo.png`.

## Business Charts
- **Functional Over Flashy**: Charts are designed for utilitarian data interpretation rather than decorative flair. Use clear, accessible color scales that map logically to the data (e.g., semantic colors for statuses: green for 'Completed', yellow for 'Pending', red for 'Failed').
- **Interactive Legends**: Allow users to isolate data points. Clicking a legend item should grey out or hide other categories, letting administrators focus on specific metrics without visual noise.
- **Actionable Tooltips & Drill-Downs**: Data visualization should always act as a gateway to deeper actions. Where applicable (e.g., Top Donors), pair visualizations with immediate access to profiles or contact actions.
- **Contextual Scales**: Use simple layout components for charts, avoiding overlapping elements. Ensure labels have enough contrast against background colors to maintain readability.