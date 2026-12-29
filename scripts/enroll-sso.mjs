import { parseArgs } from 'node:util'
import { ConnectionType, WorkOS } from '@workos-inc/node'

const usage =
  'Usage: node scripts/enroll-sso.mjs --domain example.com --org org_... --connection conn_... [--require]'
class EnrollmentError extends Error {}

function options(args) {
  try {
    return parseArgs({
      args,
      options: {
        domain: { type: 'string' },
        org: { type: 'string' },
        connection: { type: 'string' },
        require: { type: 'boolean' },
      },
    }).values
  } catch {
    throw new EnrollmentError(usage)
  }
}

// Print one statement for the operator to review. This tool has no database access.
export async function enrollmentSql(workos, args) {
  const { domain: input, org, connection, require: enforce } = options(args)
  if (!/^org_[A-Za-z0-9]+$/.test(org) || !/^conn_[A-Za-z0-9]+$/.test(connection) || !input)
    throw new EnrollmentError(usage)
  if (
    input.length > 253 ||
    !input.includes('.') ||
    input.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  )
    throw new EnrollmentError('Supply one exact DNS domain in ASCII.')
  const domain = input.toLowerCase()

  const [organization, link] = await Promise.all([
    workos.organizations.getOrganization(org),
    workos.sso.getConnection(connection),
  ])
  if (organization.id !== org || link.id !== connection || link.organizationId !== org)
    throw new EnrollmentError('The connection must belong to the specified WorkOS organization.')
  if (
    link.state !== 'active' ||
    !Object.values(ConnectionType).includes(link.type) ||
    !/(SAML|OIDC)$/i.test(link.type)
  )
    throw new EnrollmentError('An active SAML or OIDC connection is required.')
  if (
    !organization.domains.some(
      (d) =>
        d.domain.toLowerCase() === domain &&
        d.state === 'verified' &&
        (!d.organizationId || d.organizationId === org),
    )
  )
    throw new EnrollmentError('The exact domain must be verified for this WorkOS organization.')

  if (!enforce) {
    const name = organization.name.trim()
    if (!name || /[\x00-\x1f\x7f]/.test(name))
      throw new EnrollmentError('Invalid WorkOS organization name.')
    // Plain INSERT intentionally fails for an existing domain, preserving its tenant and policy.
    return `INSERT INTO sso_domains (domain, organization_id, connection_id, name, required)
VALUES ('${domain}', '${org}', '${connection}', '${name.replaceAll("'", "''")}', 0);`
  }

  // Check at execution time in the same statement. An empty domain cannot be locked down.
  return `UPDATE sso_domains SET required = 1
WHERE domain = '${domain}' AND organization_id = '${org}' AND connection_id = '${connection}'
  AND required = 0
  AND (
    SELECT COUNT(*) > 0 AND COUNT(*) = COUNT(i.user_id)
    FROM auth_users u LEFT JOIN sso_identities i
      ON i.user_id = u.id AND i.organization_id = sso_domains.organization_id
      AND i.connection_id = sso_domains.connection_id
    WHERE lower(substr(u.email, instr(u.email, '@') + 1)) = sso_domains.domain
  );`
}

if (import.meta.main) {
  try {
    if (!process.env.WORKOS_API_KEY)
      throw new EnrollmentError('Set WORKOS_API_KEY in the environment.\n' + usage)
    const sdk = new WorkOS(process.env.WORKOS_API_KEY)
    console.log(await enrollmentSql(sdk, process.argv.slice(2)))
  } catch (error) {
    // API errors may contain sensitive response details. Keep stdout SQL-only.
    console.error(
      error instanceof EnrollmentError
        ? error.message
        : 'WorkOS lookup failed. Check the API key, environment and IDs.',
    )
    process.exitCode = 1
  }
}
