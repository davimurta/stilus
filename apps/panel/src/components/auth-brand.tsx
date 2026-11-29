import { BrandMark } from "@/components/brand-mark";
import { messages } from "@/lib/messages";

export function AuthBrand() {
  return (
    <p className="auth-brand">
      <span className="auth-mark">
        <BrandMark />
      </span>
      <span className="auth-name">{messages.appTitle}</span>
    </p>
  );
}
