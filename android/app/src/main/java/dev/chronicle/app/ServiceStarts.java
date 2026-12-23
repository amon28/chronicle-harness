package dev.chronicle.app;

/**
 * When the background protection may be ended. Android closes the app when a service that was asked for with
 * startForegroundService is stopped before it has put itself in the foreground – so work that failed at once (an image
 * refused, Stop tapped right after the start) closed it. A stop that comes that early is kept here, and the service
 * ends itself once it has arrived (decision 606).
 */
final class ServiceStarts {
    private int onTheWay = 0; // asked for, onStartCommand not reached yet
    private boolean stopWanted = false;

    /** A start is asked for: an earlier stop no longer counts. */
    synchronized void asked() {
        onTheWay++;
        stopWanted = false;
    }

    /** Android refused to start it: nothing will arrive. */
    synchronized void refused() {
        if (onTheWay > 0) onTheWay--;
    }

    /** → true: stop it now; false: it ends itself when it arrives. */
    synchronized boolean stop() {
        if (onTheWay == 0) return true;
        stopWanted = true;
        return false;
    }

    /** The service has put itself in the foreground. → true: it was no longer wanted, and no other start is on its way. */
    synchronized boolean arrived() {
        if (onTheWay > 0) onTheWay--;
        if (onTheWay > 0 || !stopWanted) return false;
        stopWanted = false;
        return true;
    }
}
