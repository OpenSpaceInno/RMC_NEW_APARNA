import { Card, CardContent, CardHeader, CardDescription, CardTitle } from "@/components/ui/card";
import { LucideIcon } from "lucide-react";
import { ReactNode } from "react";

interface StatCardProps {
  title: string;
  value: string | number;
  description?: string;
  icon: LucideIcon;
  badge?: ReactNode;
  trend?: string;
  onClick?: () => void;
}

export const StatCard = ({ title, value, description, icon: Icon, badge, trend, onClick }: StatCardProps) => {
  return (
    <Card
      className={`border-[#E2E8F0] bg-white border-t-2 border-t-[#F28C00] ${
        onClick ? "cursor-pointer hover:shadow-md hover:border-[#56A9E8]/60 transition-all" : ""
      }`}
      onClick={onClick}
    >
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardDescription className="text-xs font-semibold uppercase tracking-wide text-[#64748B]">
            {title}
          </CardDescription>
          <div className="h-8 w-8 rounded-md bg-[#F3F5F7] border border-[#E2E8F0] flex items-center justify-center">
            <Icon className="h-4 w-4 text-[#263746]" />
          </div>
        </div>
        <CardTitle className="text-3xl font-bold text-[#F28C00] tabular-nums pt-1">
          {value}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between">
          {badge && <div>{badge}</div>}
          {trend && <span className="text-xs text-[#64748B]">{trend}</span>}
        </div>
        {description && <p className="text-xs text-[#64748B] mt-2">{description}</p>}
      </CardContent>
    </Card>
  );
};
