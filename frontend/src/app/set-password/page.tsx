import type { Metadata } from "next";
import SetPasswordForm from "./SetPasswordForm";

export const metadata: Metadata = {
  title: { absolute: "Set your password | STEMmantra Admin" },
  robots: { index: false, follow: false },
  // The one-time token lives in the URL fragment; never send this page's URL anywhere.
  referrer: "no-referrer",
};

export default function SetPasswordPage() {
  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-slate-50 px-4 py-12 font-sans">
      <SetPasswordForm />
    </div>
  );
}
