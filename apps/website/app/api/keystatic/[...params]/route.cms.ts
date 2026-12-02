/* Schreibzugriff des Redaktionssystems auf inhalt/ (nur lokal mit PLOTRA_CMS=1) */
import { makeRouteHandler } from '@keystatic/next/route-handler';
import config from '../../../../keystatic.config';

export const { POST, GET } = makeRouteHandler({ config });
