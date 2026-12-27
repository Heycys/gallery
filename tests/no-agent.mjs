import { AGENT_VARIABLES } from "../src/cli/agent-skill.mjs";

// No command a test runs is an Agent's, whoever runs the tests: an Agent without the skill has a line of its own on stderr
// (src/cli/agent-skill.mjs; tests/unit/agent-skill.mjs sets the variables it asks for). Imported first by unit/workspace-env.mjs and
// by the unit files that make their children's environment themselves.
for (const name of Object.values(AGENT_VARIABLES).flat()) delete process.env[name];
