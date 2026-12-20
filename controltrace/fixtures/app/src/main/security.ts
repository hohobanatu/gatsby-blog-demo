export interface SenderEvent {
  senderFrame?: { origin?: string };
}

export function validateSender(event: SenderEvent): boolean {
  return event.senderFrame?.origin === 'app://planning';
}
