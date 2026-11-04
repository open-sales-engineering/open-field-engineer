# Portable workflows and private legacy memory

## Provider-neutral workflow skills

Settings offers complete `skills/<name>/SKILL.md` directories in a ZIP with a
plain `workflow-manifest.json`, portability notes and the project's MIT license.
Names/descriptions are valid Agent Skills frontmatter. Base instructions come
from the same independently authored playbook catalog used by runtime drafting.
No vendor registry, CLI, delegation mechanism or model is required: a compatible
host can activate the skill, or an agent can read the complete Markdown.

The default export contains only committed neutral instructions. Customer
records, evidence, endpoints, credentials and provider configuration are not
exported. Personal workflow additions require two explicit opt-ins and may
contain private information; review them before sharing. User additions retain
their own ownership rather than being automatically relicensed.

Import the plain versioned JSON manifest, not an executable/archive. Upload
requires an ownership/intended-use acknowledgement. Each skill remains in an
owner-private thirty-minute quarantine until its text and exact target workflow
are reviewed. Applying changes only personal drafting preferences, with
optimistic settings-version checks and append/replace controls. It cannot grant
tools, run scripts, change models/budgets, override evidence validation or relax
customer/Career/privacy/action boundaries.

## Neutral legacy profile/history administration

Memory supports explicit own-data profiles in this neutral format:

```json
{
  "format": "ofe-legacy-memory",
  "schemaVersion": 1,
  "entries": [
    {
      "content": "Synthetic user-reviewed working preference.",
      "kind": "preference",
      "purposeHint": "unknown",
      "label": "Synthetic imported history item"
    }
  ]
}
```

Only plain JSON up to 512 KB and 200 items is accepted. No original application
profile folder, arbitrary local/server path or vendor SDK history is scanned.
The file is untrusted data, never permission or automatic active memory.

Quarantine is private to the importing owner and excluded from every memory
recall/generator. Each item must be discarded or explicitly reviewed into
private Career or a selected Work/customer scope. Career-hinted content cannot
enter Work. Other Work imports require explicit non-Career/customer-scope
confirmation; an old customer hint requires choosing a real current customer,
never automatic name/ID relabeling.

Accepted items become ordinary pinned manual memories, not forged
source-backed facts. They can be edited/forgotten in Memory. Import receipts
deduplicate repeated content/purpose/customer/kind and prevent silently
resurrecting forgotten imports. Recapture requires a separate explicit opt-in.
Deleting a private preview/history does not delete already accepted facts;
expired previews are removed on access. Up to ten previews are retained across
both portability workspaces.

Current-purpose export includes at most 200 visible purpose memories and their
review-only old customer hints, and fails explicitly above the 512 KB portability
budget. It is not a full application backup or a claim that arbitrary legacy
vendor formats are supported. Work/customer, private Career and personal prompt
data remain separate throughout upload, review, export and recall.
