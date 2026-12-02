import React from 'react';
import {
  Briefcase,
  Car,
  CreditCard,
  Gamepad2,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  Laptop,
  PiggyBank,
  Plane,
  PlusCircle,
  Repeat,
  RotateCcw,
  Shield,
  ShoppingBag,
  Sparkles,
  Tag,
  Target,
  TrendingUp,
  Utensils,
  Wallet,
  type LucideProps,
} from 'lucide-react';

const ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  wallet: Wallet,
  landmark: Landmark,
  'piggy-bank': PiggyBank,
  'trending-up': TrendingUp,
  'credit-card': CreditCard,
  utensils: Utensils,
  home: Home,
  car: Car,
  'heart-pulse': HeartPulse,
  'gamepad-2': Gamepad2,
  repeat: Repeat,
  'graduation-cap': GraduationCap,
  'shopping-bag': ShoppingBag,
  tag: Tag,
  briefcase: Briefcase,
  laptop: Laptop,
  'rotate-ccw': RotateCcw,
  'plus-circle': PlusCircle,
  target: Target,
  shield: Shield,
  plane: Plane,
  sparkles: Sparkles,
};

export const AVAILABLE_ICONS = Object.keys(ICON_MAP);

export function DynamicIcon({
  name,
  className = 'w-4 h-4',
  style,
}: {
  name?: string | null;
  className?: string;
  style?: React.CSSProperties;
}) {
  const Icon = (name && Object.hasOwn(ICON_MAP, name) ? ICON_MAP[name] : null) || Tag;
  return <Icon className={className} style={style} />;
}

export const COLOR_SWATCHES = [
  '#DDB15B',
  '#52C785',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#F59E0B',
  '#F97316',
  '#EF4444',
  '#06B6D4',
  '#14B8A6',
  '#64748B',
];
