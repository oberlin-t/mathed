;;; dump.el --- dump mathed.el's behaviour on a corpus as JSON, for the TS conformance test.
;; Run: MATHED_LISP=/path/to/dir/with/mathed.el bun run dump
;; Writes test/fixtures.json. The typing helpers mirror hunt2/h.el.
(require 'mathed) (require 'json)
(mathed--load-names)
(setq mathed-cache-dir (make-temp-file "mathed-empty-" t)) ; keeps mathed-mode from pruning the real cache

(defvar dump-root (file-name-directory (directory-file-name (file-name-directory (or load-file-name buffer-file-name)))))
(defun dump-rd (f) (with-temp-buffer (insert-file-contents (expand-file-name f dump-root))
                                     (split-string (buffer-string) "\n" t)))

(defmacro mt (&rest body) `(with-temp-buffer (mathed-mode) (let ((mathed--enabled t)) ,@body)))
(defun cmd (f) (setq this-command f) (call-interactively f) (mathed--post-command))
(defun ty (str) (dolist (c (string-to-list str))
  (let ((last-command-event c)) (setq this-command 'mathed-insert) (call-interactively #'mathed-insert) (mathed--post-command))))

(defun jv (x)
  "List tree -> vectors."
  (cond ((null x) [])
        ((symbolp x) (symbol-name x))
        ((consp x) (vconcat (mapcar #'jv x)))
        (t x)))

(defun props-now ()
  (let (out)
    (dolist (p '(mathed-slash mathed-group mathed-den-group mathed-limit))
      (dotimes (i (1- (point-max)))
        (when (get-text-property (1+ i) p) (push (vector i (substring (symbol-name p) 7)) out))))
    (vconcat (sort out (lambda (a b) (or (< (aref a 0) (aref b 0))
                                         (and (= (aref a 0) (aref b 0)) (string< (aref a 1) (aref b 1)))))))))

(defun state-now ()
  (list :text (buffer-substring-no-properties (point-min) (point-max))
        :point (1- (point)) :props (props-now)))

(defmacro safe (&rest body)
  `(condition-case e (progn ,@body) (error (format "ERR %S" e))))

(defun type-seq (str)
  "STR with <BS> <DEL> <L> <R> <HOME> <END> tokens."
  (mt (condition-case e
          (with-timeout (5 (error "TIMEOUT"))
            (let ((i 0) (n (length str)))
              (while (< i n)
                (cond
                 ((string-match "\\`<\\(BS\\|DEL\\|L\\|R\\|TAB\\|HOME\\|END\\)>" (substring str i))
                  (let ((tok (match-string 1 (substring str i))))
                    (cmd (pcase tok ("BS" 'mathed-delete-backward) ("DEL" 'mathed-delete-forward)
                           ("L" 'mathed-backward) ("R" 'mathed-forward) ("TAB" 'mathed-next-slot)
                           ("HOME" 'mathed-beginning-of-line) ("END" 'mathed-end-of-line)))
                    (setq i (+ i (length tok) 2))))
                 (t (ty (substring str i (1+ i))) (setq i (1+ i))))))
            (state-now))
        (error (list :err (format "%S" e))))))

(defun line-dump (l)
  (list :input l
        :kind (symbol-name (mathed--line-kind l))
        :tokens (safe (jv (mathed--tokens l)))
        :stops (safe (jv (mathed--stops l)))
        :markCols (safe (jv (mathed--mark-cols l)))
        :caretStops (safe (jv (mathed--caret-stops l)))
        :moveStops (safe (let ((mathed--thin-stops t)) (jv (mathed--caret-stops l))))
        :prose (safe (let ((p (mathed--prose l))) (if p (jv p) :null)))
        :marked (safe (mathed--marked l))
        :body (safe (mathed--body l))
        :ghosts (safe (jv (mathed--ghosts l)))
        :closeGhosts (safe (mathed--close-ghosts l))
        :markedNoGhost (safe (let ((mathed-ghost-brackets nil)) (mathed--marked l)))
        :bodyPlain (safe (let ((mathed-show-markers nil)) (mathed--body l)))
        :markedPlain (safe (let ((mathed-show-markers nil)) (mathed--marked l)))
        :typed (type-seq l)))

(let* ((lines (append (dump-rd "test/corpus-base.txt") (dump-rd "test/corpus-extra.txt") (dump-rd "test/corpus-fuzz.txt")))
       (edits (append (dump-rd "test/edits.txt") (dump-rd "test/edits-fuzz.txt")))
       (count 0)
       (out (list :lines (vconcat (mapcar (lambda (l) (setq count (1+ count)) (line-dump l)) lines))
                  :preambles (vconcat (list (mathed--preamble "") (mathed--preamble "#let a = 1")
                                            (let ((mathed-show-markers nil)) (mathed--preamble ""))
                                            (let ((mathed-ghost-brackets nil)) (mathed--preamble ""))))
                  :edits (vconcat (mapcar (lambda (s) (append (list :input s) (type-seq s))) edits)))))
  (ignore count)
  (let ((coding-system-for-write 'utf-8))
    (with-temp-file (expand-file-name "test/fixtures.json" dump-root)
      (insert (decode-coding-string (json-serialize out :null-object :null :false-object :false) 'utf-8))))
  (message "dumped %d lines, %d edit scripts" (length lines) (length edits)))
