Macusanite 0.1.21. The reader gains a table of contents ribbon, and the sample's section colours now have a guard against renamed headings.

## Highlights
- **A table of contents ribbon.** The reader shows one tick per heading in the right gutter; the section in view is highlighted, hover or focus opens the full outline, and a click jumps to that section. It stays out of the editor and the worldbuilding canvas.
- **A colour for every section.** Each outline row is tinted with its section's colour, and its tick uses the same colour. The current tick uses the full colour. The sample vault gives every heading its own colour, so the ribbon reads as a spectrum.
- **Keyboard and pointer fixes.** The ribbon keeps a visible focus ring, Escape closes the panel even under the pointer, and a pinned panel closes on a click elsewhere.
- **Renamed headings cannot lose their colour in silence.** A new test resolves every section colour in the sample vault against the headings the index extracts, so a stale key fails the suite.
