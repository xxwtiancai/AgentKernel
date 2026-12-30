export interface MaildirMessage {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly body: string
  readonly replyTo?: string
}

export interface MaildirScan {
  readonly appended: number
  readonly duplicate: number
  readonly quarantined: number
  readonly pending: number
}

/** Scan a single host-authorized route on a private POSIX filesystem. */
export declare function scanMaildir(root: string, from: string, to: string,
  onAppend?: (message: MaildirMessage) => void): MaildirScan
