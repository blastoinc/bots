import { createConnection } from "mysql2/promise"

// MYSQL_TEST_URL needs an account that can create databases.
export const server = process.env.MYSQL_TEST_URL
export async function emptyDatabase(name) {
  const connection = await createConnection({ uri: server, allowPublicKeyRetrieval: true })
  await connection.query("DROP DATABASE IF EXISTS " + name)
  await connection.query("CREATE DATABASE " + name)
  await connection.end()
  const url = new URL(server)
  url.pathname = "/" + name
  return url.href
}
