import Link from "next/link";

export function BackToSignIn() {
  return (
    <span>
      Remembered it?{" "}
      <Link href="/login" className="text-ink font-semibold underline underline-offset-4">
        Back to sign in
      </Link>
    </span>
  );
}
