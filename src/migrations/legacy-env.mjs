// What Gallery 0.4 was told by the environment that 0.5.0 reads no more (5a-G), for gallery doctor to say it is set and can go
// (src/cli/doctor.mjs): GALLERY_WORKSPACE named the workspace every command ran on; 0.5.0 has no workspace (a command names a
// document by its file's path, docs/folders.md "The commands"), and nothing else of src reads the variable. Here, among what reads
// the old layout (the migration's), so that it is the one place the old name stands.

/** The value of GALLERY_WORKSPACE in `env` as the user set it, or null when it is not set (or set to nothing). */
export const legacyWorkspaceVariable = (env = process.env) => {
  const value = env?.GALLERY_WORKSPACE;
  return typeof value === "string" && value.trim() ? value : null;
};

/** What gallery doctor says of it (`value`: legacyWorkspaceVariable's), a note: nothing to do but take it away. */
export const legacyWorkspaceSaid = (value) => `设了 GALLERY_WORKSPACE=${value}：0.5.0 起命令不读它了（文档用文件路径指明），可以去掉`;
