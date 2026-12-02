"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";

import { ThemeToggle } from "@/components/shared/theme-toggle";
import { cn } from "@/lib/utils";

import { BrandLogo } from "./brand-logo";
import { HeroLink } from "./hero-link";

const marketingNav = [
  { title: "Product", href: "/#product" },
  { title: "Features", href: "/#features" },
  { title: "Who it's for", href: "/#roles" },
  { title: "Pricing", href: "/pricing" },
];

/**
 * Option B "Floating pill" (design system, "Landing page"): see-through over the hero, so the
 * nebula runs behind it; once the page scrolls it shrinks into a frosted pill inset from the
 * edges. It overlaps the hero by its own height (-mb-[72px]); the hero pads for it.
 */
export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const logoRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // The logo's needle turns once over the length of the page and is back on north at the top.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const turn = max > 0 ? (window.scrollY / max) * 360 : 0;
      logoRef.current?.style.setProperty("--needle-turn", `${turn}deg`);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  const floating = scrolled || open;

  return (
    <header data-scrolled={scrolled} className="sticky top-0 z-50 -mb-[72px] h-[72px] px-2 md:px-4">
      <div
        data-header-bar
        className={cn(
          "ease-ballo mx-auto flex w-full items-center justify-between gap-4 rounded-full transition-[max-width,height,margin,padding,background-color,box-shadow] duration-300",
          floating
            ? "bg-shell/90 mt-2.5 h-[60px] max-w-[960px] pr-2 pl-4 shadow-[0_0_0_1px_var(--line),0_10px_30px_rgb(0_0_0/0.08)] backdrop-blur-xl"
            : "h-[72px] max-w-[1180px] px-2 md:px-0",
        )}
      >
        <Link ref={logoRef} href="/" className="rounded-full">
          <BrandLogo motion="settle" />
        </Link>

        <nav
          aria-label="Sections"
          className={cn(
            "hidden items-center gap-1 rounded-full p-1 transition-colors duration-300 lg:flex",
            floating ? "bg-transparent" : "bg-shell",
          )}
        >
          {marketingNav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="text-mute hover:bg-card hover:text-ink rounded-full px-4 py-2 text-sm font-semibold transition-colors"
            >
              {item.title}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <div className="bg-soft grid size-11 place-items-center rounded-full">
            <ThemeToggle />
          </div>
          <Link
            href="/login"
            className="hover:bg-soft hidden h-11 items-center rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors sm:inline-flex"
          >
            Sign in
          </Link>
          <HeroLink href="/signup" className="hidden sm:inline-flex">
            Start free trial
          </HeroLink>
          <button
            type="button"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="bg-soft grid size-11 place-items-center rounded-full lg:hidden"
          >
            {open ? <X className="size-[18px]" /> : <Menu className="size-[18px]" />}
          </button>
        </div>
      </div>

      <div className={cn("mx-auto max-w-[960px] pt-2 lg:hidden", open ? "block" : "hidden")}>
        <nav
          aria-label="Sections"
          className="bg-shell flex flex-col gap-1 rounded-3xl p-3 shadow-[0_0_0_1px_var(--line),0_10px_30px_rgb(0_0_0/0.08)] backdrop-blur-md"
        >
          {marketingNav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className="hover:bg-card rounded-full px-4 py-3 text-[15px] font-medium"
            >
              {item.title}
            </Link>
          ))}
          <div className="mt-2 flex flex-col gap-2 sm:hidden">
            <HeroLink href="/signup" className="justify-center">
              Start free trial
            </HeroLink>
            <Link
              href="/login"
              onClick={() => setOpen(false)}
              className="bg-soft flex h-11 items-center justify-center rounded-full text-sm font-semibold"
            >
              Sign in
            </Link>
          </div>
        </nav>
      </div>
    </header>
  );
}
