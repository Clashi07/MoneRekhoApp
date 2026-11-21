import nodemailer, { type Transporter } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import type { ChannelMessage, ChannelSender, ChannelUser } from "./types";

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** Emails each notification to the account owner's address through an SMTP relay. Plain text only. */
export class EmailSender implements ChannelSender {
  readonly kind = "email" as const;
  private transport: Transporter;

  constructor(
    smtpUrl: string,
    private from: string,
    private ownerEmail: string,
    transport?: Transporter,
    private mailTo?: string,
  ) {
    const options: SMTPTransport.Options = { url: smtpUrl, connectionTimeout: 10_000, socketTimeout: 15_000 };
    this.transport = transport ?? nodemailer.createTransport(options);
  }

  appliesTo(user: ChannelUser) {
    return user.email.toLowerCase() === this.ownerEmail.toLowerCase();
  }

  /** Exposed for tests. */
  buildMail(user: ChannelUser, msg: ChannelMessage) {
    const text = [msg.body, msg.url ?? "", `— ${msg.source} via MoneRekho`].filter(Boolean).join("\n\n");
    return {
      from: this.from,
      to: this.mailTo ?? user.email,
      subject: oneLine(msg.title).slice(0, 200) || "(untitled)",
      text,
      headers: msg.priority === "high" ? { "X-Priority": "1", Importance: "high" } : undefined,
    };
  }

  async send(user: ChannelUser, msg: ChannelMessage): Promise<"sent" | "failed"> {
    try {
      await this.transport.sendMail(this.buildMail(user, msg));
      return "sent";
    } catch {
      return "failed";
    }
  }
}
