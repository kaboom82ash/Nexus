import { providerOf, type MailProvider } from '../mailAccounts'

/**
 * A small mark for the service an inbox is on (Gmail or Outlook), shown
 * beside the inbox's name. Simple drawn marks, not the services' artwork.
 */
export function ProviderLogo({ account, size = 14, provider }: { account?: string; size?: number; provider?: MailProvider }) {
  const p = provider ?? providerOf(account)
  const title = p === 'outlook' ? 'Outlook' : 'Gmail'
  return (
    <svg className={`plogo plogo--${p}`} width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={title}>
      <title>{title}</title>
      {p === 'outlook' ? (
        <>
          <rect x="9" y="5" width="13" height="14" rx="1.5" fill="#28a8ea" />
          <path d="M9 8l6.5 4.5L22 8" fill="none" stroke="#fff" strokeWidth="1.4" />
          <rect x="2" y="4" width="11" height="16" rx="2" fill="#0a64c8" />
          <ellipse cx="7.5" cy="12" rx="3" ry="3.8" fill="none" stroke="#fff" strokeWidth="1.8" />
        </>
      ) : (
        <>
          <rect x="2" y="5" width="20" height="14" rx="2" fill="#fff" stroke="#d6d6d6" strokeWidth="0.8" />
          <path d="M3 6.5l9 6.5 9-6.5" fill="none" stroke="#ea4335" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M3 6.5V18" stroke="#4285f4" strokeWidth="2.4" />
          <path d="M21 6.5V18" stroke="#34a853" strokeWidth="2.4" />
        </>
      )}
    </svg>
  )
}

/** An inbox's name with its service's mark before it. */
export function InboxName({ account, label }: { account: string | undefined; label: string }) {
  return (
    <span className="inboxname">
      <ProviderLogo account={account} /> {label}
    </span>
  )
}
