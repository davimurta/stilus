import type { Metadata } from "next";
import { RecoveryForm } from "@/components/recovery-form";
import { messages } from "@/lib/messages";

export const metadata: Metadata = { title: messages.recovery.title };

export default function RecoveryPage() {
  return (
    <main className="auth">
      <RecoveryForm />
    </main>
  );
}
