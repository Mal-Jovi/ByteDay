export const operations = {
  new: "Create a workspace",
  connect: "Connect or unlock",
  local: "Disconnect workspace",
  seal: "Encrypted backup",
  backup: "SQLite backup",
  export: "JSON export",
  restore: "Restore history",
};
export type Operation = keyof typeof operations;
export type Ticket = {
  ticket: string;
  operation: Operation;
  state: "pending" | "opened" | "dismissed" | "finished";
  expires: number;
};
