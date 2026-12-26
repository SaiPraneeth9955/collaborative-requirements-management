# Product interface review

The application prioritizes a working specification and its review lifecycle. The project library offers organization and project selection, title search and document creation. The editor provides a document-local outline, stable requirement identifiers, structured fields, undo/redo, ordering, anchored feedback and synchronization status. The review mode exposes the selected immutable revision, its hash and lifecycle status, along with added, removed and modified requirement fields. Publication references the approved review.

The interface uses a restrained neutral-paper palette with indigo actions and separate green/amber synchronization semantics. The specification heading uses a serif display face to distinguish the engineering document, while controls and body text use compact sans-serif typography. Repeated block metadata reflects the domain schema itself. Navigation stays scoped to the currently selected document. Feedback belongs inside the requirement instead of opening an unrelated messaging surface.

![Actual authenticated working draft](../evidence/screenshots/workspace.png)

The primary editing and recovery workflows are exercised by independent Playwright contexts. A 390px view stacks requirement content and controls and provides an independently scrollable local outline. Long requirement titles use a wrapping native textarea, preserving the title on narrow screens. Comparison details stack at narrow widths. Focus indicators are visible, controls have accessible names, and synchronization state uses an announced status.

![Actual mobile working draft](../evidence/screenshots/mobile.png)

The interface review is supported by browser screenshots, the authenticated workflow reports and automated axe inspections. These are scoped to the recorded fixtures and browsers. The evidence does not establish full WCAG conformance or independent usability certification. See [verification ledger](VERIFICATION.md) for the exact checks and limitations.
