'use strict';
const { DatabaseSync, backup } = require('node:sqlite');

class Database extends DatabaseSync {
  pragma(statement) {
    this.exec('PRAGMA '+statement);
  }

  transaction(work) {
    return (...args) => {
      this.exec('BEGIN IMMEDIATE');
      try {
        const value = work(...args);
        this.exec('COMMIT');
        return value;
      } catch (error) {
        this.exec('ROLLBACK');
        throw error;
      }
    };
  }

  snapshot(destination) {
    return backup(this, destination);
  }
}

module.exports = Database;
