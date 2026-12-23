// Untyped on purpose. The mysql2 declarations need Node's ambient types, which conflict with the Worker types.
export { createConnection } from "mysql2/promise"
