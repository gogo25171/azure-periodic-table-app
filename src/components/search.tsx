import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { isSearchShortcut } from '@/lib/keyboard';
import { Command, CommandInput } from './ui/command';

interface props extends React.HTMLAttributes<HTMLDivElement> {
  setTextSearch: Function;
  placeholder?: string;
}

export default function Search({
  setTextSearch,
  className,
  placeholder = 'Search resources...',
}: props) {
  const inputRef = useRef<HTMLInputElement>(null);

  // `/` jumps to the search box from anywhere on the page.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!isSearchShortcut(event)) return;
      event.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <Command
      className={cn(
        'rounded-lg border w-96 flex h-12 border-input bg-background ',
        className
      )}
    >
      <CommandInput
        ref={inputRef}
        onValueChange={(value) => setTextSearch(value)}
        className={`bg-transparent w-96 dark:text-white text-black`}
        placeholder={placeholder}
        aria-keyshortcuts="/"
      />
    </Command>
  );
}
