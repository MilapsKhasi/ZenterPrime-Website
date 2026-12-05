import { useState, useEffect } from 'react';
import { Menu, X, ArrowRight, Download, Laptop, FileSpreadsheet } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { DEFAULT_APP_RELEASE } from '../config/releaseConfig';

interface HeaderProps {
  displayVersion?: string;
  onDownloadClick: () => void;
  onFeedbackClick: () => void;
}

export default function Header({
  displayVersion = DEFAULT_APP_RELEASE.displayVersion,
  onDownloadClick,
  onFeedbackClick,
}: HeaderProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollY > 20) {
        setIsScrolled(true);
      } else {
        setIsScrolled(false);
      }
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const menuItems = [
    { label: 'Features', href: '#features' },
    { label: 'Why ZenterPrime', href: '#why-us' },
    { label: 'Gallery', href: '#gallery' },
    { label: 'Filing Live Tools', href: '#interactive-dashboard-mockup' },
    { label: 'FAQ', href: '#faq' },
  ];

  return (
    <header 
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        isScrolled 
          ? 'bg-slate-950/90 backdrop-blur-xl border-b border-violet-500/30 shadow-2xl py-3' 
          : 'bg-slate-950/70 backdrop-blur-md border-b border-white/10 py-4'
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between">
          
          {/* Logo */}
          <a href="#" className="flex items-center space-x-3 group">
            <div className="w-10 h-10 rounded-xl overflow-hidden shadow-lg shadow-violet-900/40 border border-violet-500/30 group-hover:scale-105 transition-transform duration-200 bg-slate-900">
              <img src="/ZenterPrime New Logo.png" alt="ZenterPrime Logo" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
            </div>
            <div>
              <span className="font-display font-bold text-lg tracking-tight text-white">
                Zenter<span className="text-violet-400">Prime</span>
              </span>
              <span className="block text-[9px] tracking-widest font-bold text-violet-300 uppercase font-mono leading-none">
                {displayVersion} Cinematic Edition
              </span>
            </div>
          </a>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center space-x-7 bg-slate-900/80 border border-white/10 px-6 py-2 rounded-full shadow-inner">
            {menuItems.map((item) => (
              <a 
                key={item.label}
                href={item.href} 
                className="text-xs font-semibold text-slate-300 hover:text-violet-300 transition-colors duration-150 tracking-wide uppercase"
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* CTAs */}
          <div className="hidden md:flex items-center space-x-3">
            <button 
              onClick={onFeedbackClick}
              className="text-xs font-semibold text-slate-300 hover:text-white px-4 py-2 hover:bg-white/5 rounded-lg transition-all"
            >
              Feedback Beta
            </button>
            <button 
              onClick={onDownloadClick}
              className="bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-xs font-bold px-5 py-2.5 rounded-lg shadow-lg shadow-violet-900/50 border border-violet-400/30 transition-all duration-150 flex items-center gap-1.5 cursor-pointer transform hover:-translate-y-0.5"
            >
              <Download className="w-4 h-4" />
              Download {displayVersion}
            </button>
          </div>

          {/* Mobile Menu Toggle */}
          <div className="flex md:hidden items-center">
            <button
              onClick={() => setIsOpen(!isOpen)}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 focus:outline-hidden transition-all"
              style={{ minWidth: '44px', minHeight: '44px' }}
              aria-label="Toggle Menu"
            >
              {isOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>

        </div>
      </div>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {isOpen && (
          <motion.div 
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="md:hidden bg-white border-b border-slate-100 shadow-lg overflow-hidden"
          >
            <div className="px-4 pt-2 pb-6 space-y-2">
              {menuItems.map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  onClick={() => setIsOpen(false)}
                  className="block px-4 py-3 text-base font-semibold text-slate-700 hover:text-violet-600 hover:bg-violet-50/50 rounded-xl transition-all"
                >
                  {item.label}
                </a>
              ))}
              <div className="pt-4 border-t border-slate-100 grid grid-cols-2 gap-3 px-4">
                <button
                  onClick={() => {
                    setIsOpen(false);
                    onFeedbackClick();
                  }}
                  className="w-full text-center py-2.5 border border-slate-200 text-sm font-bold text-slate-700 rounded-xl hover:bg-slate-50"
                >
                  Send Feedback
                </button>
                <button
                  onClick={() => {
                    setIsOpen(false);
                    onDownloadClick();
                  }}
                  className="w-full text-center py-2.5 bg-violet-600 text-sm font-bold text-white rounded-xl shadow-xs flex items-center justify-center gap-1 hover:bg-violet-700"
                >
                  <Download className="w-4 h-4" /> Download
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
