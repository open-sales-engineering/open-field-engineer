# Feature adoption

Open **Settings > Role, features, navigation, shortcuts and setup**, turn on
**Enable all features by default**, then **Save personal preferences**.
The preference is private to your user in the current workspace, versioned and
stored on the server. It survives client reloads and does not change peers.

The switch automatically enables all current and future **graduated** features.
**Experimental** features still require their own explicit checkbox; this switch
never opts into them. All currently shipped destinations are graduated and
remain enabled with the switch off, preserving existing behavior. No experimental
features are currently offered, so no artificial beta controls are displayed.

Navigation hiding, labels, groups and [role defaults](personal-workspace.md#roles)
remain personal layout choices. Enabling
features does not unhide a customized sidebar, grant workspace roles, configure
credentials, connect integrations, authorize model tools or start external jobs.
Normal permissions, exact-call approvals and demo restrictions remain in force.

An earlier experimental opt-in remains valid when that feature graduates.
The switch otherwise follows the current maturity/default metadata without
rewriting every stored preference when a new release arrives.

## Adding or graduating a feature

Register each destination in `viewKeys` and its explicit `featureDefinitions`
entry in the shared UI contract. State its maturity and ordinary default; the
typed exhaustive record prevents silently treating a new destination as stable.

Use the shared `isFeatureEnabled` / `isViewEnabled` resolver for availability.
Experimental maturity always requires membership in the user's
`experimentalFeatures` opt-in list, even if an erroneous built-in default is true.
Graduated availability also honors `enableAllFeatures`.

Gate experimental server entrypoints with `ExperienceService.requireFeature`
before business work, in addition to the usual identity, membership and record
ownership checks. Navigation visibility is not an authorization boundary.
Keep long-running job approvals and cancellation independent of layout changes.

When graduating a feature, update its registry maturity and test both adoption
policies, existing opt-ins and current defaults. Older clients that omit the new
top-level preference controls do not erase them during a versioned save.

New data-bearing capabilities also update the
[fictional demo fixtures and scenario coverage](demo-workspaces.md#adding-or-changing-features).
Dataset version 2 demonstrates enable-all for graduated features with no
experimental opt-ins and no added live credentials.
