import React, { Fragment, useState } from 'react';
import { Dialog, DialogPanel, DialogTitle, Transition, TransitionChild } from '@headlessui/react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useNavigate } from 'react-router-dom';
import { ChangelogDialog } from './ChangelogDialog';

interface AboutDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AboutDialog({ isOpen, onClose }: AboutDialogProps) {
  const navigate = useNavigate();
  const [changelogOpen, setChangelogOpen] = useState(false);

  function openThirdParty() {
    onClose();
    navigate('/third-party-licenses');
  }

  return (
    <Transition appear show={isOpen} as={Fragment}>
      <Dialog as="div" className="relative z-50" onClose={onClose}>
        <TransitionChild
          as={Fragment}
          enter="ease-out duration-200"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-150"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="fixed inset-0 bg-black/40" />
        </TransitionChild>

        <div className="fixed inset-0 overflow-y-auto">
          <div className="flex min-h-full items-center justify-center p-4">
            <TransitionChild
              as={Fragment}
              enter="ease-out duration-200"
              enterFrom="opacity-0 scale-95"
              enterTo="opacity-100 scale-100"
              leave="ease-in duration-150"
              leaveFrom="opacity-100 scale-100"
              leaveTo="opacity-0 scale-95"
            >
              <DialogPanel className="w-full max-w-sm bg-white rounded-xl shadow-xl transform transition-all">
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
                  <DialogTitle className="text-base font-semibold text-gray-900">
                    Über diese Anwendung
                  </DialogTitle>
                  <button
                    onClick={onClose}
                    aria-label="Schließen"
                    className="text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>

                <div className="px-6 py-6 flex flex-col items-center text-center gap-4">
                  <img src="/fenix-icon.svg" alt="FENIX Logo" className="h-20 w-20 rounded-full" />

                  <div>
                    <h2 className="text-2xl font-black tracking-widest text-gray-900">FENIX</h2>
                    <p className="text-[10px] text-red-600 tracking-wide mt-0.5 leading-tight">
                      Feuerwehr-Einsatz-Netzwerk-<br />Informations-eXchange
                    </p>
                    <p className="text-xs text-gray-400 mt-2">
                      <button
                        type="button"
                        onClick={() => setChangelogOpen(true)}
                        className="underline decoration-dotted underline-offset-2 hover:text-red-600 transition-colors"
                        title="Änderungen zur Vorgängerversion anzeigen"
                      >
                        Version {import.meta.env.VITE_APP_VERSION}
                      </button>
                      {' · LB 12'}
                    </p>
                  </div>

                  <p className="text-sm text-gray-600 leading-relaxed">
                    Verwaltungssoftware für die<br />
                    <span className="font-medium text-gray-800">
                      Freiwillige Feuerwehr der Gemeinde Heusweiler
                    </span>
                  </p>

                  <p className="text-xs text-gray-400">
                    © 2013–{new Date().getFullYear()} Freiwillige Feuerwehr der Gemeinde Heusweiler.<br />
                    Alle Rechte vorbehalten.
                  </p>
                </div>

                <div className="flex justify-between items-center px-6 py-4 border-t border-gray-200 bg-gray-50 rounded-b-xl">
                  <button
                    onClick={openThirdParty}
                    className="text-sm text-red-600 hover:underline"
                  >
                    Drittanbieter-Bibliotheken
                  </button>
                  <button
                    onClick={onClose}
                    className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
                  >
                    Schließen
                  </button>
                </div>
              </DialogPanel>
            </TransitionChild>
          </div>
        </div>
        {/* Rendered inside the About dialog so focus and outside clicks stay in the dialog stack */}
        <ChangelogDialog isOpen={changelogOpen} onClose={() => setChangelogOpen(false)} />
      </Dialog>
    </Transition>
  );
}
