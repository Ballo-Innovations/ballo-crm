import {
  BarChart3,
  Building2,
  CalendarDays,
  FileSignature,
  FileText,
  Kanban,
  LayoutDashboard,
  Lightbulb,
  Palette,
  Megaphone,
  MessageCircle,
  Settings,
  Target,
  type LucideIcon,
} from "lucide-react";

/** Icons live here (not in site.ts) so the nav config stays serialisable. Tabs keep theirs for the command palette. */
export const NAV_ICONS: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/pipeline": Kanban,
  "/accounts": Building2,
  "/leads": Target,
  "/forecast": BarChart3,
  "/engagement": CalendarDays,
  "/messages": MessageCircle,
  "/templates": FileText,
  "/studio": Palette,
  "/campaigns": Megaphone,
  "/contracts": FileSignature,
  "/intelligence": Lightbulb,
  "/settings": Settings,
};
