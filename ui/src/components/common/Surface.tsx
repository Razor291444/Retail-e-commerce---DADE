import React from 'react';

export interface SurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
}

export function Surface({
  children,
  className = '',
  padded = true,
  ...props
}: SurfaceProps) {
  return (
    <div
      {...props}
      className={`surface ${padded ? 'p-4 md:p-5' : ''} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
