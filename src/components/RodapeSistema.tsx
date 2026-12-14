import React from 'react';
import { Empresa, ServidorInfo, Usuario } from '../types';

/** Barra de status do pé da tela, igual à dos módulos (RodapeSistema do erp-master): versão, base, filial e usuário */
export const RodapeSistema: React.FC<{ usuario: Usuario; empresa: Empresa; servidor: ServidorInfo }> = ({ usuario, empresa, servidor }) => (
  <footer className="h-6 shrink-0 px-4 flex items-center gap-4 overflow-hidden whitespace-nowrap border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-[10px] text-stone-500 dark:text-stone-400 print:hidden">
    <span>Versão {__VERSAO__}</span>
    <span className="truncate">Base: {servidor.identificacao}</span>
    <span className="truncate">Filial: {empresa.fantasia || empresa.nome}</span>
    <span className="truncate">Usuário: {usuario.nome}</span>
  </footer>
);
