import * as React from "react";
import { cn } from "@/lib/utils";

const SCROLL_REGION_TAB_INDEX = 0;

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    // A named, focusable region so keyboard users can scroll a table that is
    // wider than the screen (axe: scrollable-region-focusable).
    <div
      role="region"
      aria-label={props["aria-label"] ?? "Table"}
      tabIndex={SCROLL_REGION_TAB_INDEX}
      className="relative w-full overflow-x-auto rounded-xl border bg-card focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <table className={cn("w-full caption-bottom text-sm", className)} {...props} />
    </div>
  );
}
const TableHeader = (p: React.ComponentProps<"thead">) => <thead className={cn("bg-muted/50 [&_tr]:border-b", p.className)} {...p} />;
const TableBody = (p: React.ComponentProps<"tbody">) => <tbody className={cn("[&_tr:last-child]:border-0", p.className)} {...p} />;
const TableRow = ({ className, ...p }: React.ComponentProps<"tr">) => (
  <tr className={cn("border-b transition-colors hover:bg-muted/40", className)} {...p} />
);
const TableHead = ({ className, ...p }: React.ComponentProps<"th">) => (
  <th className={cn("h-10 px-4 text-left align-middle text-xs font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase", className)} {...p} />
);
const TableCell = ({ className, ...p }: React.ComponentProps<"td">) => (
  <td className={cn("px-4 py-3 align-middle", className)} {...p} />
);

export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell };
