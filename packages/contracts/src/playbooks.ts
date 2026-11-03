export const playbooks = [
  {
    id:'cfp-suggestions',
    title:'CFP suggestions',
    phase:'Field work',
    description:'Find source-backed calls for proposals and draft relevant talk angles.',
    instruction:'Research calls for proposals using only the supplied interests/background and explicitly approved read-only source tools. Never invent conferences, CFP links or deadlines. Do not submit proposals or create external records.',
  },
  {
    id: 'discovery',
    title: 'Discovery brief',
    phase: 'Pre-sales',
    description: 'Map the problem, stakeholders and open questions.',
    instruction: 'Build a discovery brief: recorded business context, stakeholder map, technical constraints, qualification gaps, and prioritized questions. Clearly mark anything not evidenced.',
  },
  {
    id: 'demo',
    title: 'Demo plan',
    phase: 'Pre-sales',
    description: 'Connect the demonstration to measurable outcomes.',
    instruction: 'Draft a demo plan tied to recorded customer outcomes. Include an agenda, scenarios, proof points to validate, risks, and questions. Do not invent product functionality.',
  },
  {
    id: 'evaluation',
    title: 'Evaluation plan',
    phase: 'Pre-sales',
    description: 'Make success criteria and decision gates explicit.',
    instruction: 'Draft a technical evaluation plan with evidence-backed goals, proposed measurable success criteria, prerequisites, responsibilities, milestones, risks and decision gates. Label proposed criteria as proposals.',
  },
  {
    id: 'follow-up',
    title: 'Follow-up draft',
    phase: 'Post-sales',
    description: 'Turn the conversation into an agreed next step.',
    instruction: 'Write a customer-facing follow-up draft using recorded engagement notes. Separate agreed actions from proposals. Include a concise recap, next steps and unanswered questions. Do not fabricate dates, commitments or quotes. Use we/our for the sender when appropriate.',
  },
  {
    id: 'handoff',
    title: 'Delivery handoff',
    phase: 'Post-sales',
    description: 'Carry technical context into implementation.',
    instruction: 'Prepare a delivery handoff: goals, current technical context, evaluation evidence, known risks, stakeholders, open decisions, and next actions. Distinguish verified requirements from assumptions.',
  },
  {
    id: 'adoption',
    title: 'Adoption review',
    phase: 'Post-sales',
    description: 'Find the next obstacle to realized value.',
    instruction: 'Prepare an adoption review from available evidence: intended outcomes, observed progress, adoption blockers, missing measurements, and proposed next actions. Do not invent usage metrics or impact.',
  },
  {
    id: 'renewal',
    title: 'Renewal brief',
    phase: 'Post-sales',
    description: 'Connect evidence of value to renewal risks.',
    instruction: 'Draft a renewal brief: evidenced outcomes, stakeholder changes if recorded, known commercial/technical risks, missing evidence, and proposed validation steps. Never invent revenue or success metrics.',
  },
  {
    id: 'rfi',
    title: 'RFI answer',
    phase: 'Pre-sales',
    description: 'Answer requirements without inventing capabilities.',
    instruction: 'Answer the supplied RFI requirement using recorded evidence and explicitly approved sources only. Provide the draft answer, evidence references, limitations, and questions requiring product or legal verification.',
  },
] as const;

export type Playbook = typeof playbooks[number];
